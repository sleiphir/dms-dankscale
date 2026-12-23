function isMullvadName(name) {
    return /\.mullvad\.ts\.net\.?$/i.test(name || "");
}

function matchesDevice(device, query) {
    return [device.name, device.hostName, device.dnsName, device.os, device.owner]
        .concat(device.ips || [])
        .some(value => (value || "").toLowerCase().includes(query));
}

function canSendToDevice(self, device) {
    if (!device || device.isSelf || !device.online || device.mullvad)
        return false;
    // Unknown (0) and missing values occur on older daemons. Tailscale's
    // TaildropTargetAvailable enum is 1. Other reported values are failures.
    if (typeof device.taildropTarget === "number" && device.taildropTarget !== 0)
        return device.taildropTarget === 1;
    return !!self?.userId && self.userId === device.userId;
}

function accountLabel(profile) {
    if (!profile)
        return "";
    if (profile.nickname && profile.nickname !== profile.account)
        return profile.nickname;
    return profile.tailnet || profile.account || profile.id;
}

function parseAccounts(output) {
    const trimmed = output.trim();
    if (!trimmed)
        return [];
    if (trimmed.startsWith("[")) {
        const profiles = JSON.parse(trimmed);
        return profiles.filter(profile => profile?.id).map(profile => ({
            id: String(profile.id),
            tailnet: profile.tailnet || "",
            account: profile.account || "",
            nickname: profile.nickname || "",
            active: profile.selected === true
        }));
    }
    // Tailscale versions without --json mark the active text row with '*'.
    const profiles = [];
    for (const line of trimmed.split("\n").slice(1)) {
        const match = line.trim().match(/^(\S+)\s+(\S+)\s+(.+?)\s*(\*)?$/);
        if (match)
            profiles.push({ id: match[1], tailnet: match[2], account: match[3], nickname: "", active: !!match[4] });
    }
    return profiles;
}

function parseMullvadExitNodes(output) {
    const lines = output.split(/\r?\n/);
    const headerIndex = lines.findIndex(line => /^\s*IP\s+HOSTNAME\s+COUNTRY\s+CITY\s+STATUS\s*$/.test(line));
    if (headerIndex === -1)
        return [];
    const header = lines[headerIndex];
    const hostStart = header.indexOf("HOSTNAME");
    const countryStart = header.indexOf("COUNTRY");
    const cityStart = header.indexOf("CITY");
    const statusStart = header.indexOf("STATUS");
    const devices = [];
    for (const line of lines.slice(headerIndex + 1)) {
        const dnsName = line.slice(hostStart, countryStart).trim().replace(/\.$/, "");
        if (!isMullvadName(dnsName))
            continue;
        const country = line.slice(countryStart, cityStart).trim();
        const city = line.slice(cityStart, statusStart).trim();
        const place = {
            country: country === "-" ? "" : country,
            countryCode: "",
            // The list adds an "Any" row per country that repeats one of its city servers.
            city: city === "-" || city === "Any" ? "" : city,
            priority: 0
        };
        const location = locationLabel(place);
        const status = line.slice(statusStart).trim();
        const ip = line.slice(0, hostStart).trim();
        devices.push({
            id: dnsName,
            name: location || dnsName.split(".")[0],
            hostName: dnsName.split(".")[0],
            dnsName: dnsName,
            ip: ip,
            ips: ip ? [ip] : [],
            os: "Mullvad",
            mullvad: true,
            online: !/^offline\b/i.test(status),
            exitNodeOption: true,
            location: place.country ? place : null,
            routes: []
        });
    }
    return devices;
}

function parseLocation(location) {
    if (!location)
        return null;
    return {
        country: location.Country || "",
        countryCode: (location.CountryCode || "").toUpperCase(),
        city: location.City || "",
        priority: location.Priority || 0
    };
}

function locationLabel(location) {
    if (!location)
        return "";
    return [location.city, location.country].filter(value => value).join(", ");
}

function flagEmoji(code) {
    if (!/^[A-Za-z]{2}$/.test(code || ""))
        return "";
    return String.fromCodePoint(...code.toUpperCase().split("").map(c => 0x1F1A5 + c.charCodeAt(0)));
}

function bestNode(nodes) {
    let best = null;
    for (const node of nodes) {
        if (!best
            || (node.online && !best.online)
            || (node.online === best.online && (node.location?.priority || 0) > (best.location?.priority || 0)))
            best = node;
    }
    return best;
}

function byName(a, b) {
    return a.name.localeCompare(b.name);
}

function groupMullvadByCountry(devices) {
    const countries = new Map();
    for (const device of devices) {
        const location = device.location || {};
        const name = location.country || "Other";
        const key = location.countryCode || name;
        let country = countries.get(key);
        if (!country) {
            country = { id: key, code: location.countryCode || "", name: name, flag: flagEmoji(location.countryCode), nodes: [], cities: new Map() };
            countries.set(key, country);
        }
        country.nodes.push(device);
        const cityName = location.city || name;
        let city = country.cities.get(cityName);
        if (!city) {
            city = { id: key + "/" + cityName, name: cityName, nodes: [] };
            country.cities.set(cityName, city);
        }
        city.nodes.push(device);
    }
    return Array.from(countries.values()).map(country => {
        const cities = Array.from(country.cities.values()).map(city => {
            city.nodes.sort(byName);
            return Object.assign(city, { best: bestNode(city.nodes) });
        }).sort(byName);
        return Object.assign(country, { cities: cities, best: bestNode(country.nodes) });
    }).sort(byName);
}

function compactName(value) {
    return (value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function serverAliases(hostName) {
    const name = (hostName || "").toLowerCase();
    const short = name.replace(/-wg-/, "-");
    return [name, short].reduce((aliases, value) =>
        aliases.concat(compactName(value), compactName(value.replace(/-0+(?=\d+$)/, "-"))), []);
}

function matchesServer(node, needle) {
    if ((node.dnsName || "").toLowerCase().startsWith(needle))
        return true;
    if (/^[\d.]*\.[\d.]*$/.test(needle) || needle.includes(":"))
        return (node.ips || []).some(ip => ip.toLowerCase().includes(needle));
    const compact = compactName(needle);
    return compact !== "" && serverAliases(node.hostName).some(alias => alias.includes(compact));
}

function countrySummary(country) {
    return { id: country.id, code: country.code, name: country.name, flag: country.flag };
}

function countryRow(country) {
    return { id: "country:" + country.id, kind: "country", country: country, place: country };
}

function cityRow(country, city, nested) {
    return { id: "city:" + city.id, kind: "city", country: countrySummary(country), place: city, nested: nested };
}

function serverRow(country, city, node) {
    const place = { name: node.hostName, nodes: [node], best: node };
    return { id: "server:" + node.id, kind: "server", country: countrySummary(country), cityName: city.name, place: place, nested: false };
}

function countryRows(country) {
    const best = { id: "best:" + country.id, kind: "best", country: country, place: country, nested: true };
    return [best].concat(country.cities.map(city => cityRow(country, city, true)));
}

function searchMullvad(countries, query) {
    const needle = (query || "").trim().toLowerCase();
    if (!needle || (needle.length > 2 && "mullvad".startsWith(needle)))
        return countries.map(countryRow);
    const rows = [];
    const cities = [];
    const servers = [];
    for (const country of countries) {
        if (country.name.toLowerCase().includes(needle) || country.code.toLowerCase() === needle) {
            rows.push(countryRow(country));
            continue;
        }
        for (const city of country.cities) {
            if (city.name.toLowerCase().includes(needle)) {
                cities.push(cityRow(country, city, false));
                continue;
            }
            for (const node of city.nodes) {
                if (matchesServer(node, needle))
                    servers.push(serverRow(country, city, node));
            }
        }
    }
    servers.sort((a, b) => byName(a.place, b.place));
    return rows.concat(cities, servers);
}

function expandMullvadRows(rows, countryId) {
    const result = [];
    for (const row of rows) {
        result.push(row);
        if (row.kind === "country" && row.country.id === countryId && row.country.cities.length > 1) {
            for (const city of row.country.cities)
                result.push(cityRow(row.country, city, true));
        }
    }
    return result;
}

function hasCities(row) {
    return row.kind === "country" && row.country.cities.length > 1;
}

function isLocationSelected(row, active) {
    return row.kind !== "best" && !!active && row.place.nodes.some(node => node.id === active.id);
}

function canActivateLocation(row, active) {
    return hasCities(row) || isLocationSelected(row, active) || !!row.place.best?.online;
}

function locationSubtitle(row, active) {
    if (isLocationSelected(row, active))
        return row.kind === "server" ? "Connected" : "Connected via " + active.hostName;
    const servers = countLabel(row.place.nodes.length, "server", "servers");
    const parts = [];
    if (row.kind === "best")
        parts.push("Recommended server in " + row.country.name);
    else if (row.kind === "server")
        parts.push([row.cityName, row.country.name].join(", "));
    else if (row.kind === "city")
        parts.push(...(row.nested ? [servers] : [row.country.name, servers]));
    else
        parts.push(hasCities(row) ? countLabel(row.country.cities.length, "city", "cities") : row.country.cities[0].name, servers);
    if (!row.place.best?.online)
        parts.push("offline");
    return parts.join(" • ");
}

function countLabel(count, singular, plural) {
    return count + " " + (count === 1 ? singular : plural);
}

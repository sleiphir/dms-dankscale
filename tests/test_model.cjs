const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const model = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, "../services/TailscaleModel.js"), "utf8"), model);

const self = { userId: "7" };
const peer = { userId: "7", online: true, ips: ["100.64.0.8", "fd7a:115c:a1e0::8"] };
assert.equal(model.canSendToDevice(self, peer), true);
assert.equal(model.canSendToDevice(self, { ...peer, userId: "9" }), false);
assert.equal(model.canSendToDevice(self, { ...peer, taildropTarget: 7 }), false);
assert.equal(model.canSendToDevice(self, { ...peer, taildropTarget: 1, mullvad: true }), false);
assert.equal(model.canSendToDevice(self, { ...peer, taildropTarget: 1, online: false }), false);
assert.equal(model.matchesDevice(peer, "a1e0::8"), true);

const accounts = model.parseAccounts(JSON.stringify([
    { id: "work", tailnet: "company", account: "user@example.com", nickname: "Work VPN", selected: true },
    { id: "home", tailnet: "personal", account: "user@example.com", nickname: "user@example.com" }
]));
assert.equal(accounts[0].active, true);
assert.equal(model.accountLabel(accounts[0]), "Work VPN");
assert.equal(model.accountLabel(accounts[1]), "personal");
const legacy = model.parseAccounts("ID Tailnet Account\nabcd example user@example.com *");
assert.equal(legacy[0].id, "abcd");
assert.equal(legacy[0].account, "user@example.com");
assert.equal(legacy[0].active, true);

function exitNodeRow(ip, hostname, country, city, status) {
    return " " + [ip.padEnd(16), hostname.padEnd(32), country.padEnd(24), city.padEnd(20), status].join(" ");
}
const table = [
    exitNodeRow("IP", "HOSTNAME", "COUNTRY", "CITY", "STATUS"),
    exitNodeRow("100.64.0.9", "laptop.example.ts.net", "-", "-", "-"),
    exitNodeRow("100.64.0.10", "relay.mullvad.ts.net", "United States", "New York", "-")
].join("\n");
const locations = model.parseMullvadExitNodes(table);
assert.equal(locations.length, 1);
assert.equal(locations[0].name, "New York, United States");
assert.equal(locations[0].ip, "100.64.0.10");
assert.equal(model.matchesDevice(locations[0], "new york"), true);

const node = (host, code, city, priority, online = true) =>
    ({ id: host, name: city, hostName: host, dnsName: host + ".mullvad.ts.net", online, location: { country: code, countryCode: code, city, priority } });
const grouped = model.groupMullvadByCountry([
    node("se-sto-1", "SE", "Stockholm", 300, false),
    node("se-sto-2", "SE", "Stockholm", 200),
    node("se-got-1", "SE", "Gothenburg", 100),
    node("jp-tyo-1", "JP", "Tokyo", 50)
]);
assert.equal(grouped[1].cities[1].best.hostName, "se-sto-2");
const search = query => Array.from(model.searchMullvad(grouped, query), row => row.id);
assert.deepEqual(search("tokyo"), ["city:JP/Tokyo"]);
assert.deepEqual(search("tyo"), ["server:jp-tyo-1"]);
assert.deepEqual(search("se-sto"), ["server:se-sto-1", "server:se-sto-2"]);
assert.deepEqual(search("se-sto-1.mullvad.ts.net"), ["server:se-sto-1"]);
assert.deepEqual(search("net"), []);
const paris = (number, ip) => ({ ...node("fr-par-wg-" + number, "FR", "Paris", 100), ips: [ip, "fd7a:115c:a1e0::" + number] });
const french = model.groupMullvadByCountry([paris("001", "100.64.1.1"), paris("002", "100.64.1.2"), paris("101", "100.64.2.1")]);
const searchFrench = query => Array.from(model.searchMullvad(french, query), row => row.place.name);
for (const query of ["fr-par-wg-001", "par-wg-001", "parwg001", "par001", "par-001", "PAR 001", "frpar001", "wg001", "wg1 ", "100.64.1.1", "a1e0::001"])
    assert.ok(searchFrench(query).includes("fr-par-wg-001"), query);
assert.deepEqual(searchFrench("par001"), ["fr-par-wg-001"]);
assert.deepEqual(searchFrench("par1"), ["fr-par-wg-001", "fr-par-wg-101"]);
assert.deepEqual(searchFrench("100.64.1"), ["fr-par-wg-001", "fr-par-wg-002"]);
assert.deepEqual(searchFrench("fd"), []);
assert.deepEqual(searchFrench("-"), []);
assert.deepEqual(search("mullvad"), search(""));
const [server] = model.searchMullvad(grouped, "se-sto-1");
assert.equal(server.place.best.hostName, "se-sto-1");
assert.equal(model.locationSubtitle(server, null), "Stockholm, SE • offline");
assert.equal(server.country.nodes, undefined);
assert.equal(model.canActivateLocation(server, null), false);
assert.equal(model.canActivateLocation(server, server.place.best), true);
const [city] = model.searchMullvad(grouped, "stockholm");
assert.equal(model.canActivateLocation(city, null), true);
assert.equal(model.isLocationSelected(city, server.place.best), true);
assert.equal(model.isLocationSelected(city, null), false);
const best = model.countryRows(grouped[1])[0];
assert.equal(best.place.best.hostName, "se-sto-2");
assert.equal(model.isLocationSelected(best, best.place.best), false);
assert.equal(model.expandMullvadRows(model.searchMullvad(grouped, ""), "SE").length, 4);

console.log("Device, Taildrop, account, and Mullvad model checks passed.");

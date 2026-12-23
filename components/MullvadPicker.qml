import QtQuick
import QtQuick.Controls
import qs.Common
import qs.DCommon.Widgets
import "../services/TailscaleModel.js" as Model

FocusScope {
    id: picker

    property string countryId: ""
    signal back

    readonly property var countries: TailscaleService.mullvadCountries
    readonly property var country: countryId ? (countries.find(c => c.id === countryId) ?? null) : null
    readonly property var rows: country
        ? Model.countryRows(country)
        : Model.searchMullvad(countries, search.text)

    function reset(query) {
        countryId = "";
        search.text = query || "";
        list.resetPosition();
    }

    function focusSearch() {
        search.forceActiveFocus();
    }

    function goBack() {
        if (!countryId) {
            picker.back();
            return;
        }
        const previous = countryId;
        countryId = "";
        list.resetPosition();
        const index = rows.findIndex(row => row.kind === "country" && row.country.id === previous);
        if (index >= 0) {
            list.select(index);
            Qt.callLater(() => {
                list.positionViewAtIndex(index, ListView.Center);
                list.savedY = list.contentY - list.originY;
            });
        }
        focusSearch();
    }

    function openCountry(target) {
        countryId = target.id;
        list.resetPosition();
        picker.forceActiveFocus();
    }

    function activate(row) {
        if (!row)
            return;
        if (Model.hasCities(row))
            openCountry(row.country);
        else
            TailscaleService.toggleMullvadLocation(row);
    }

    function handleKeys(event) {
        if (event.key === Qt.Key_Down || event.key === Qt.Key_Up) {
            if (!rows.length)
                return;
            const delta = event.key === Qt.Key_Down ? 1 : -1;
            const index = list.currentIndex < 0 && delta < 0 ? rows.length - 1
                : Math.max(0, Math.min(rows.length - 1, list.currentIndex + delta));
            list.select(index);
            list.positionViewAtIndex(index, ListView.Contain);
            list.savedY = list.contentY - list.originY;
        } else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
            activate(list.currentIndex < 0 ? rows[0] : rows[list.currentIndex]);
        } else if (event.key === Qt.Key_Right && countryId === "" && list.currentIndex >= 0
                && Model.hasCities(rows[list.currentIndex])) {
            activate(rows[list.currentIndex]);
        } else if (event.key === Qt.Key_Left && countryId !== "") {
            goBack();
        } else if (event.key === Qt.Key_Escape) {
            if (!countryId && search.text)
                search.text = "";
            else
                goBack();
        } else {
            return;
        }
        event.accepted = true;
    }

    Keys.onPressed: event => picker.handleKeys(event)

    Item {
        id: searchKeys
        Keys.onPressed: event => picker.handleKeys(event)
    }

    Item {
        id: header
        anchors.top: parent.top
        anchors.left: parent.left
        anchors.right: parent.right
        height: 40

        DActionButton {
            id: backButton
            anchors.left: parent.left
            anchors.verticalCenter: parent.verticalCenter
            iconName: "arrow_back"
            iconColor: Theme.surfaceText
            onClicked: picker.goBack()
        }

        StyledText {
            anchors.left: backButton.right
            anchors.leftMargin: Theme.spacingS
            anchors.right: countText.left
            anchors.rightMargin: Theme.spacingS
            anchors.verticalCenter: parent.verticalCenter
            elide: Text.ElideRight
            textFormat: Text.PlainText
            text: picker.country ? [picker.country.flag, picker.country.name].filter(v => v).join("  ") : "Mullvad VPN"
            font.weight: Font.Medium
        }

        StyledText {
            id: countText
            anchors.right: parent.right
            anchors.rightMargin: Theme.spacingS
            anchors.verticalCenter: parent.verticalCenter
            text: picker.country
                ? Model.countLabel(picker.country.nodes.length, "server", "servers")
                : Model.countLabel(picker.countries.length, "country", "countries")
            font.pixelSize: Theme.fontSizeSmall
            color: Theme.surfaceVariantText
        }
    }

    DTextField {
        id: search
        visible: !picker.country
        anchors.top: header.bottom
        anchors.topMargin: Theme.spacingXS
        width: parent.width
        leftIconName: "search"
        showClearButton: true
        placeholderText: "Find a country, city or server…"
        ignoreUpDownKeys: true
        keyForwardTargets: [searchKeys]
        onTextChanged: list.resetPosition()
    }

    ListView {
        id: list
        anchors.top: picker.country ? header.bottom : search.bottom
        anchors.topMargin: Theme.spacingS
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        clip: true
        spacing: Theme.spacingXS
        boundsBehavior: Flickable.StopAtBounds
        currentIndex: -1
        model: picker.rows

        property string selectedId: ""
        property real savedY: 0

        function resetPosition() {
            selectedId = "";
            savedY = 0;
            currentIndex = -1;
            positionViewAtBeginning();
        }

        function select(index) {
            currentIndex = index;
            selectedId = picker.rows[index]?.id || "";
        }

        onContentYChanged: {
            if (moving || dragging)
                savedY = contentY - originY;
        }

        onModelChanged: Qt.callLater(() => {
            list.forceLayout();
            list.currentIndex = list.selectedId ? picker.rows.findIndex(row => row.id === list.selectedId) : -1;
            list.contentY = list.originY + Math.min(list.savedY, Math.max(0, list.contentHeight - list.height));
        })

        ScrollBar.vertical: ScrollBar {
            onPressedChanged: {
                if (!pressed)
                    list.savedY = list.contentY - list.originY;
            }
        }

        delegate: ExitOption {
            id: row

            required property var modelData
            required property int index

            width: ListView.view.width
            enabled: Model.canActivateLocation(modelData, TailscaleService.activeMullvadNode)
            highlighted: index === list.currentIndex
            selected: Model.isLocationSelected(modelData, TailscaleService.activeMullvadNode)
            dimmed: !modelData.place.best?.online
            leadingText: modelData.nested ? "" : modelData.country.flag
            leadingIcon: modelData.kind === "best" ? "bolt" : (modelData.kind === "country" ? "public" : "location_on")
            trailingIcon: Model.hasCities(modelData) ? "chevron_right" : (selected ? "check" : "")
            title: modelData.kind === "best" ? "Best available" : modelData.place.name
            subtitle: Model.locationSubtitle(modelData, TailscaleService.activeMullvadNode)
            onActivated: {
                list.select(index);
                picker.activate(modelData);
            }
        }

        StyledText {
            visible: picker.rows.length === 0
            anchors.centerIn: parent
            text: search.text ? "No matching locations" : "No Mullvad locations"
            color: Theme.surfaceVariantText
        }
    }
}

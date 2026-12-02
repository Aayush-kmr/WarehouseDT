import SwiftUI

// Here now strip, person card and activity picker (design.md 11.5).

/// A round face: the person's initial on their marker color, a green dot while here, faded while away.
struct PersonFace: View {
    let person: PeopleFile.Person
    var here: Bool
    var size: CGFloat = 44
    /// Draws a ring in the sheet's glass so overlapping faces read apart.
    var ring = false

    var body: some View {
        ZStack {
            Circle().fill(LinearGradient(colors: [person.color.opacity(0.55), person.color.opacity(0.22)],
                                         startPoint: .top, endPoint: .bottom))
            Circle().stroke(person.color.opacity(here ? 0.9 : 0.4), lineWidth: max(1.5, size * 0.04))
            Text(person.initial)
                .font(.system(size: size * 0.42, weight: .semibold, design: .rounded))
                .foregroundStyle(DS.Colors.textPrimary)
        }
        .frame(width: size, height: size)
        .overlay {
            if ring { Circle().stroke(DS.Colors.canvasRaised, lineWidth: 2).padding(-1) }
        }
        .saturation(here ? 1 : 0.2)
        .opacity(here ? 1 : 0.45)
        .overlay(alignment: .bottomTrailing) {
            if here {
                Circle().fill(DS.Colors.good)
                    .frame(width: size * 0.28, height: size * 0.28)
                    .overlay(Circle().stroke(DS.Colors.canvasRaised, lineWidth: max(1.5, size * 0.05)))
                    .offset(x: size * 0.02, y: size * 0.02)
            }
        }
        .accessibilityHidden(true)
    }
}

/// The faces of everyone here, small, next to the Devices title (the peek strip). Hidden when nobody's here.
struct HereNowFaces: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let here = model.people.people.filter { model.people.status($0.id)?.shownHere == true }
        if !here.isEmpty {
            HStack(spacing: -8) {
                ForEach(here) { p in
                    Button { withAnimation(Motion.cardOpen) { model.openPerson(p.id) } } label: {
                        PersonFace(person: p, here: true, size: 30, ring: true)
                    }
                    .buttonStyle(.plain)
                    .frame(minWidth: 30, minHeight: 44)
                    .accessibilityLabel("\(p.name), here now")
                    .accessibilityIdentifier("herenow.face.\(p.id)")
                }
            }
            .transition(.opacity.combined(with: .scale(scale: 0.8)))
        }
    }
}

/// "Here now" at the top of the Devices sheet: every person, here or away, with what they're doing.
struct HereNowSection: View {
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model

    var body: some View {
        let people = model.people.people
        if !people.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                ZoneHeader(title: "Here now", trailing: hereCount)
                HStack(spacing: 8) {
                    ForEach(people) { p in tile(p) }
                }
                .padding(.horizontal, DS.Space.margin)
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("herenow")
        }
    }

    private var hereCount: String? {
        let n = model.people.statuses.filter(\.shownHere).count
        return n == 0 ? "Nobody here" : nil
    }

    private func tile(_ p: PeopleFile.Person) -> some View {
        let here = model.people.status(p.id)?.shownHere == true
        let line = model.people.statusLine(p.id, session: session)
        return Button { withAnimation(Motion.cardOpen) { model.openPerson(p.id) } } label: {
            HStack(spacing: 10) {
                PersonFace(person: p, here: here, size: 40)
                VStack(alignment: .leading, spacing: 1) {
                    Text(p.name).ds(.headline).foregroundStyle(here ? DS.Colors.textPrimary : DS.Colors.textSecondary)
                    Text(line).ds(.footnote).secondaryText().lineLimit(2).truncationMode(.tail)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 10)
            .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
            .background(DS.Colors.fill1, in: RoundedRectangle(cornerRadius: DS.Radius.cell, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(p.name)
        .accessibilityValue(line)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("herenow.\(p.id)")
    }
}

// MARK: - Card

/// The person card header: face, name, status, close.
struct PersonCardHeader: View {
    let person: PeopleFile.Person
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model

    var body: some View {
        let here = model.people.status(person.id)?.shownHere == true || (model.people.isMe(person.id) && model.people.status(person.id)?.present == true)
        HStack(spacing: 12) {
            PersonFace(person: person, here: here, size: 48)
            VStack(alignment: .leading, spacing: 1) {
                Text(model.people.isMe(person.id) ? "\(person.name) (you)" : person.name)
                    .ds(.title).foregroundStyle(DS.Colors.textPrimary).lineLimit(1).minimumScaleFactor(0.8)
                    .accessibilityAddTraits(.isHeader)
                Text(model.people.statusLine(person.id, session: session)).ds(.subhead).secondaryText().lineLimit(2)
                    .contentTransition(.opacity)
                    .accessibilityIdentifier("person.status")
            }
            Spacer(minLength: 4)
            IconButton(symbol: "xmark", label: "Close", size: 36) {
                withAnimation(Motion.cardDismiss) { model.closeCard() }
            }
            .accessibilityIdentifier("card.close")
        }
        .padding(.leading, DS.Space.margin)
        .padding(.trailing, 16)
        .frame(minHeight: 72)
        .accessibilityAction(.escape) { model.closeCard() }
    }
}

/// The person card body: on your own card, the activity picker.
struct PersonCard: View {
    let person: PeopleFile.Person
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model

    static func height(mine: Bool) -> CGFloat { mine ? 360 : 200 }

    var body: some View {
        VStack(alignment: .leading, spacing: DS.Space.s5) {
            if model.people.isMe(person.id) {
                ActivityPicker(person: person)
            } else {
                Text(model.people.status(person.id)?.shownHere == true
                     ? "Only \(person.name) can change what they're doing."
                     : "\(person.name) shows up here when they're at the warehouse.")
                    .ds(.footnote).secondaryText()
                    .padding(.horizontal, DS.Space.margin)
            }
        }
        .padding(.top, 8)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("person.\(person.id)")
    }
}

/// Automatic plus the activities this person can do; writes their `activity_entity` (design.md 11.5).
struct ActivityPicker: View {
    let person: PeopleFile.Person
    @Environment(AppModel.self) private var model
    @State private var pending: String??
    @State private var error: String?
    @State private var failures = 0

    var body: some View {
        let current = pending ?? model.people.status(person.id)?.override
        let options = model.people.contract.pickerActivities(for: person.id)
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel(text: "What you're doing")
            FlowChips(spacing: 8) {
                Chip(title: "Automatic", selected: current == nil, symbol: "sparkles") { set(nil) }
                    .accessibilityIdentifier("activity.automatic")
                ForEach(options) { a in
                    Chip(title: a.label, selected: current == a.id, symbol: Self.symbol(a.id)) { set(a.id) }
                        .accessibilityIdentifier("activity.\(a.id)")
                }
            }
            .shake(failures, cornerRadius: DS.Radius.cell)
            Text("Only you can change what you're doing.").ds(.footnote).foregroundStyle(DS.Colors.textTertiary)
            if let error {
                Label(error, systemImage: "exclamationmark.triangle.fill").ds(.footnote).foregroundStyle(DS.Colors.dangerText)
            }
        }
        .padding(.horizontal, DS.Space.margin)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("activity.picker")
    }

    static func symbol(_ id: String) -> String {
        switch id {
        case "coding": "laptopcomputer"
        case "working": "briefcase.fill"
        case "gaming": "gamecontroller.fill"
        case "watching_tv": "tv.fill"
        case "fixing_car": "wrench.adjustable.fill"
        case "chilling": "sofa.fill"
        default: "circle.fill"
        }
    }

    private func set(_ activity: String?) {
        HapticCenter.shared.play(.light)
        withAnimation(Motion.crossfade) { pending = .some(activity) }
        Task {
            do {
                try await model.people.setOverride(activity, for: person.id)
                error = nil
            } catch {
                self.error = "Couldn't reach the hub. Try again."
                failures += 1
                HapticCenter.shared.play(.warning)
            }
            withAnimation(Motion.crossfade) { pending = nil }
        }
    }
}

/// Chips that wrap onto more lines.
struct FlowChips: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        let width = rows.map { $0.width }.max() ?? 0
        let height = rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(rows.count - 1, 0))
        return CGSize(width: proposal.width ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews: subviews) {
            var x = bounds.minX
            for i in row.items {
                let size = subviews[i].sizeThatFits(.unspecified)
                subviews[i].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row { var items: [Int] = []; var width: CGFloat = 0; var height: CGFloat = 0 }

    private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = [Row()]
        for i in subviews.indices {
            let size = subviews[i].sizeThatFits(.unspecified)
            let extra = rows[rows.count - 1].items.isEmpty ? size.width : size.width + spacing
            if rows[rows.count - 1].width + extra > width, !rows[rows.count - 1].items.isEmpty {
                rows.append(Row())
            }
            var row = rows[rows.count - 1]
            row.width += row.items.isEmpty ? size.width : size.width + spacing
            row.height = max(row.height, size.height)
            row.items.append(i)
            rows[rows.count - 1] = row
        }
        return rows
    }
}

// MARK: - Settings

/// Ghost mode for yourself (design.md 11.2): everyone sees you as away.
struct GhostModeTile: View {
    let person: PeopleFile.Person
    @Environment(AppModel.self) private var model
    @State private var pending: Bool?
    @State private var failed = false

    var body: some View {
        let on = pending ?? (model.people.status(person.id)?.ghost ?? false)
        HStack(spacing: 12) {
            Image(systemName: "eye.slash").font(.system(size: 17, weight: .semibold)).foregroundStyle(person.color)
                .frame(width: 24)
            VStack(alignment: .leading, spacing: 2) {
                Text("Ghost mode").ds(.headline).foregroundStyle(DS.Colors.textPrimary)
                Text(failed ? "Couldn't reach the hub. Try again." : "Everyone sees you as away.")
                    .ds(.footnote).foregroundStyle(failed ? DS.Colors.dangerText : DS.Colors.textSecondary)
            }
            Spacer(minLength: 4)
            Toggle("Ghost mode", isOn: Binding(get: { on }, set: { set($0) }))
                .labelsHidden()
                .tint(person.color)
                .accessibilityIdentifier("ghost.toggle")
        }
        .padding(.horizontal, 16)
        .frame(maxWidth: .infinity, minHeight: 64)
        .background(DS.Colors.fill1, in: RoundedRectangle(cornerRadius: DS.Radius.group, style: .continuous))
        .accessibilityElement(children: .contain)
    }

    private func set(_ next: Bool) {
        HapticCenter.shared.play(next ? .medium : .light)
        pending = next
        Task {
            do {
                try await model.people.setGhost(next, for: person.id)
                failed = false
            } catch {
                failed = true
                HapticCenter.shared.play(.warning)
            }
            pending = nil
        }
    }
}

// MARK: - Place devices (design.md 11.6)

/// Settings > Place devices: pick a device, then tap the floor where it really is.
struct PlaceDevicesList: View {
    @Environment(Session.self) private var session
    @Environment(AppModel.self) private var model
    @State private var moved: Set<String> = []

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(model.placingDevice.flatMap { id in session.info(id: id) }.map { "Tap the floor where \($0.name) is." }
                 ?? "Pick a device, then tap the floor where it really is.")
                .ds(.subhead).foregroundStyle(model.placingDevice == nil ? DS.Colors.textSecondary : model.accent.textColor)
                .padding(.horizontal, DS.Space.margin + 4)
                .padding(.vertical, 8)
                .contentTransition(.opacity)
                .animation(Motion.crossfade, value: model.placingDevice)
                .accessibilityIdentifier("placing.hint")
            let rows = session.orderedDevices
            VStack(spacing: 0) {
                ForEach(Array(rows.enumerated()), id: \.element.id) { i, info in
                    row(info)
                    if i < rows.count - 1 { Hairline(leading: 64) }
                }
            }
            .background(DS.Colors.fill1, in: RoundedRectangle(cornerRadius: DS.Radius.group, style: .continuous))
            .clipShape(RoundedRectangle(cornerRadius: DS.Radius.group, style: .continuous))
            .padding(.horizontal, DS.Space.margin)
        }
        .onChange(of: session.devices) { old, new in
            for d in new where old.first(where: { $0.id == d.id })?.position != d.position { moved.insert(d.id) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("placing")
    }

    private func row(_ info: DeviceInfo) -> some View {
        let picked = model.placingDevice == info.id
        return Button { model.pickForPlacing(info.id) } label: {
            HStack(spacing: 14) {
                IconTile(symbol: info.symbol, color: info.color, on: picked)
                VStack(alignment: .leading, spacing: 1) {
                    Text(info.name).ds(.headline).foregroundStyle(DS.Colors.textPrimary)
                    Text(picked ? "Tap the floor" : moved.contains(info.id) ? "Moved" : info.zone.title)
                        .ds(.subhead).foregroundStyle(picked ? model.accent.textColor : DS.Colors.textSecondary)
                }
                Spacer(minLength: 8)
                if picked {
                    Image(systemName: "hand.tap.fill").foregroundStyle(model.accent.textColor)
                } else if moved.contains(info.id) {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(DS.Colors.good)
                }
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 60)
            .background(picked ? model.accent.soft : .clear)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowPressStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(info.name)
        .accessibilityValue(picked ? "Selected. Tap the floor where it is." : moved.contains(info.id) ? "Moved" : "")
        .accessibilityAddTraits(picked ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("place.\(info.id)")
    }
}

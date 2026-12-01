import Photos
import SwiftUI

/// Un solo menú de filtros: tipo + fecha + álbum, combinables.
struct FilterSheet: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var f: FilterState

    init(start: FilterState) { _f = State(initialValue: start) }

    var body: some View {
        NavigationStack {
            Form {
                Section("Tipo") {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 100), spacing: 8)], spacing: 8) {
                        ForEach(MediaKind.allCases) { k in
                            Button { f.kind = k } label: {
                                VStack(spacing: 4) {
                                    Image(systemName: k.icon).font(.title3)
                                    Text(verbatim: k.title).font(.caption.weight(.semibold)).lineLimit(2).multilineTextAlignment(.center)
                                }
                                .frame(maxWidth: .infinity, minHeight: 58)
                                .foregroundStyle(Color.cocoa)
                                .background(f.kind == k ? Color.rose.opacity(0.35) : Color.sand.opacity(0.6), in: RoundedRectangle(cornerRadius: 12))
                                .overlay(RoundedRectangle(cornerRadius: 12).stroke(f.kind == k ? Color.roseDeep : Color.clear, lineWidth: 1.5))
                            }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(f.kind == k ? .isSelected : [])
                            .accessibilityIdentifier("kind.\(k.rawValue)")
                        }
                    }.padding(.vertical, 4)
                }
                Section("Fecha") {
                    Picker("Periodo", selection: $f.date) {
                        ForEach(DatePreset.allCases.filter { $0 != .month || f.date == .month }) { p in
                            Text(verbatim: p == .month ? f.dateLabel : p.title).tag(p)
                        }
                    }.accessibilityIdentifier("filters.period")
                    // Elegir «Desde» o «Hasta» pasa a un rango propio; con un periodo se muestran sus fechas.
                    DatePicker("Desde", selection: day(\.from, 0), in: ...Date(), displayedComponents: .date)
                        .accessibilityIdentifier("filters.from")
                    DatePicker("Hasta", selection: day(\.to, 1), in: ...Date(), displayedComponents: .date)
                        .accessibilityIdentifier("filters.to")
                    NavigationLink { MonthsView(f: $f) } label: { Label("Elegir un mes", systemImage: "calendar") }
                        .accessibilityIdentifier("months.open")
                }
                Section("Álbum") {
                    NavigationLink { AlbumsView(f: $f) } label: {
                        HStack {
                            Label("Álbum", systemImage: "rectangle.stack")
                            Spacer()
                            Text(verbatim: f.albumTitle ?? String(localized: "Todos")).foregroundStyle(Color.cocoa.opacity(0.7))
                        }
                    }.accessibilityIdentifier("album.open")
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color.paper.ignoresSafeArea())
            .navigationTitle("Filtros").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Restablecer") { f = FilterState() }.accessibilityIdentifier("filters.reset") }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Aplicar") { store.filter = f; dismiss() }.bold().accessibilityIdentifier("filters.apply")
                }
            }
        }
    }
}

extension FilterSheet {
    /// Fecha mostrada: la del rango propio, o la del periodo elegido (fin = último día incluido).
    func day(_ key: WritableKeyPath<FilterState, Date>, _ end: Int) -> Binding<Date> {
        Binding(get: {
            guard f.date != .custom, let r = f.range else { return f[keyPath: key] }
            return end == 0 ? r.0 : min(r.1.addingTimeInterval(-1), Date())
        }, set: { v in
            var x = f
            if x.date != .custom, let r = x.range { (x.from, x.to) = (r.0, min(r.1.addingTimeInterval(-1), Date())) }
            x[keyPath: key] = v
            x.date = .custom
            f = x
        })
    }
}

struct AlbumsView: View {
    @Binding var f: FilterState
    @Environment(\.dismiss) private var dismiss
    @State private var albums: [AlbumItem]?

    var body: some View {
        List {
            Button { f.albumID = nil; f.albumTitle = nil; dismiss() } label: { row(String(localized: "Todos los álbumes"), nil, f.albumID == nil) }
            if let albums {
                ForEach(albums) { a in
                    Button { f.albumID = a.id; f.albumTitle = a.title; dismiss() } label: { row(a.title, a.count, f.albumID == a.id) }
                        .accessibilityIdentifier(a.recents ? "album.recents" : "album.row")
                }
            } else {
                ProgressView()
            }
        }
        .navigationTitle("Álbumes")
        .task { if albums == nil { albums = await Task.detached { Library.albums() }.value } }
    }

    private func row(_ t: String, _ n: Int?, _ on: Bool) -> some View {
        HStack {
            Text(verbatim: t).foregroundStyle(Color.cocoa)
            Spacer()
            if let n { Text(n.formatted()).foregroundStyle(Color.cocoa.opacity(0.6)) }
            if on { Image(systemName: "checkmark").foregroundStyle(Color.roseDeep) }
        }
    }
}

struct MonthsView: View {
    @EnvironmentObject var store: Store
    @Binding var f: FilterState
    @Environment(\.dismiss) private var dismiss
    @State private var months: [MonthItem]?

    var body: some View {
        List {
            if let months {
                if let r = months.randomElement() {
                    Button { pick(r) } label: { Label("Mes al azar", systemImage: "shuffle").foregroundStyle(Color.cocoa) }
                }
                Section("Por revisar / total") {
                    ForEach(months) { m in
                        Button { pick(m) } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                HStack {
                                    Text(verbatim: m.start.formatted(.dateTime.month(.wide).year())).font(.body.weight(.semibold))
                                    Spacer()
                                    Text(verbatim: "\(m.left.formatted()) / \(m.total.formatted())").font(.caption.monospacedDigit())
                                }
                                ProgressView(value: Double(m.total - m.left), total: Double(max(m.total, 1))).tint(.mintDeep)
                            }.foregroundStyle(Color.cocoa)
                        }
                    }
                }
            } else {
                ProgressView()
            }
        }
        .navigationTitle("Por mes")
        .task {
            if months == nil {
                let d = store.decidedIDs
                months = await Task.detached { Library.months(d) }.value
            }
        }
    }

    private func pick(_ m: MonthItem) {
        f.date = .month
        f.month = m.start
        dismiss()
    }
}

struct SimilarView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var scanner: SimilarScanner
    @State private var marks: [String: Bool] = [:] // id -> borrar
    @State private var full: PHAsset?
    @State private var filters = false

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(spacing: 14) {
                    FilterBar(prefix: "similar.", open: { filters = true }) { EmptyView() }
                    content
                }.padding(12)
            }
            .background(Color.paper.ignoresSafeArea())
            .navigationTitle("Fotos similares").navigationBarTitleDisplayMode(.inline)
            .onAppear {
                if scanner.interrupted && !scanner.running { scan() } // reanuda un análisis que iOS cortó
                scanner.prune(queued: Set(store.trash)) // en cola o borradas: fuera del grupo
            }
            .fullScreenCover(isPresented: Binding(get: { full != nil }, set: { if !$0 { full = nil } })) {
                if let a = full { FullScreenView(asset: a) { full = nil } }
            }
            .sheet(isPresented: $filters) { FilterSheet(start: store.filter) }
            // Mismo filtro que Deslizar: si cambia, los grupos se recalculan (las huellas ya están en caché).
            .onChange(of: store.filter) { _ in
                guard scanner.scanned || scanner.running else { return }
                scanner.cancel()
                scan()
            }
        }
    }

    @ViewBuilder private var content: some View {
        if scanner.running {
            VStack(spacing: 10) {
                ProgressView(value: scanner.progress).tint(.roseDeep)
                Text(verbatim: "\(String(localized: "Analizando en tu iPhone…")) \(Int(scanner.progress * 100)) %").foregroundStyle(Color.cocoa)
                Text(verbatim: "\(String(localized: "Deja la app abierta; se reanuda donde se quedó.")) \(etaText)")
                    .font(.footnote).multilineTextAlignment(.center).foregroundStyle(Color.cocoa.opacity(0.75))
                Button("Cancelar") { scanner.cancel() }.buttonStyle(PillStyle(on: false))
            }.padding(.top, 40)
        } else if !scanner.scanned {
            VStack(spacing: 16) {
                Image(systemName: "square.on.square").font(.system(size: 48)).foregroundStyle(Color.roseDeep)
                Text("Busca fotos casi iguales (ráfagas, repeticiones) entre las del filtro actual. Se analizan en tu iPhone; nada sale del dispositivo.")
                    .multilineTextAlignment(.center).foregroundStyle(Color.cocoa.opacity(0.8))
                Button("Buscar fotos similares") { scan() }.buttonStyle(MainButtonStyle()).accessibilityIdentifier("similar.scan")
            }.padding(.top, 40)
        } else if scanner.groups.isEmpty {
            VStack(spacing: 16) {
                Text("No hay fotos similares pendientes.").foregroundStyle(Color.cocoa)
                    .accessibilityIdentifier("similar.empty").accessibilityValue(scanner.debug)
                Button("Volver a buscar") { scan() }.buttonStyle(PillStyle(on: false)).accessibilityIdentifier("similar.scan")
            }.padding(.top, 40)
        } else {
            HStack {
                Text(verbatim: String(localized: "\(scanner.groups.count) grupos")).font(.headline).foregroundStyle(Color.cocoa)
                    .accessibilityIdentifier("similar.count").accessibilityValue(scanner.debug)
                Spacer()
                Button("Volver a buscar") { scan() }.buttonStyle(PillStyle(on: false)).accessibilityIdentifier("similar.scan")
            }
            Text("La mejor de cada grupo queda marcada para guardar. Toca ✓/✕ para cambiarla y la foto para verla en grande. Nada se borra hasta «Revisar y borrar».")
                .font(.footnote).foregroundStyle(Color.cocoa.opacity(0.75))
            Button("Guardar la mejor y poner el resto en cola (todos)") { scanner.groups.forEach(queue) }
                .buttonStyle(MainButtonStyle()).accessibilityIdentifier("similar.queueAll")
            ForEach(Array(scanner.groups.enumerated()), id: \.element.id) { i, g in groupCard(g, i) }
        }
    }

    private func groupCard(_ g: SimilarGroup, _ i: Int) -> some View {
        let dels = g.ids.filter { isDelete($0, in: g) }
        return VStack(alignment: .leading, spacing: 8) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(Array(g.ids.enumerated()), id: \.element) { j, id in
                        Thumb(id: id, size: 116)
                            .frame(width: 116, height: 116)
                            .accessibilityIdentifier("similar.photo.\(i).\(j)")
                            .overlay(alignment: .topTrailing) {
                                Button { marks[id] = !isDelete(id, in: g) } label: {
                                    Image(systemName: isDelete(id, in: g) ? "xmark.circle.fill" : "checkmark.circle.fill")
                                        .font(.title2).foregroundStyle(isDelete(id, in: g) ? Color.roseDeep : Color.mintDeep)
                                        .background(Circle().fill(.white)).padding(5)
                                }
                                .accessibilityLabel(isDelete(id, in: g) ? Text("Borrar") : Text("Guardar"))
                                .accessibilityIdentifier("similar.mark.\(i).\(j)")
                            }
                            .overlay(alignment: .bottomLeading) {
                                if id == g.ids.first {
                                    Text("Mejor").font(.caption2.bold()).foregroundStyle(Color.cocoa)
                                        .padding(.horizontal, 6).padding(.vertical, 2)
                                        .background(Color.mint.opacity(0.9), in: Capsule()).padding(5)
                                }
                            }
                            .opacity(isDelete(id, in: g) ? 0.75 : 1)
                            .onTapGesture { full = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject }
                    }
                }
            }
            HStack {
                Button { store.startGroup(g.ids) } label: { Label("Deslizar", systemImage: "hand.draw") }
                    .buttonStyle(PillStyle(on: false)).accessibilityIdentifier("similar.swipe.\(i)")
                Spacer()
                // Todas marcadas ✓: «Guardar todas» las conserva y el grupo no vuelve a salir.
                Button { queue(g) } label: {
                    Text(verbatim: dels.isEmpty ? String(localized: "Guardar todas") : String(localized: "Poner \(dels.count) en cola"))
                }
                .buttonStyle(PillStyle(on: true)).accessibilityIdentifier("similar.queue.\(i)")
            }
        }
        .padding(10)
        .background(.white, in: RoundedRectangle(cornerRadius: 18))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("similar.group.\(i)")
    }

    private var etaText: String {
        guard let e = scanner.eta else { return String(localized: "Calculando tiempo…") }
        let m = Int((e / 60).rounded(.up))
        return m <= 1 ? String(localized: "Queda menos de 1 min.") : String(localized: "Quedan unos \(m) min.")
    }

    private func isDelete(_ id: String, in g: SimilarGroup) -> Bool { marks[id] ?? (id != g.ids.first) }

    private func queue(_ g: SimilarGroup) {
        let dels = g.ids.filter { isDelete($0, in: g) }
        if dels.isEmpty { store.keepGroup(g.ids) } else { store.queue(delete: dels, keep: g.ids.filter { !dels.contains($0) }) }
        scanner.remove(g.id)
    }

    private func scan() {
        marks = [:]
        scanner.scan(store.filter, skip: Set(store.trash).union(store.similarKept))
    }
}

struct StatsView: View {
    @EnvironmentObject var store: Store

    var body: some View {
        NavigationStack {
            List {
                Section {
                    row("Espacio liberado", bytes(store.stats.freedBytes), "sparkles")
                    row("En cola para borrar", "\(store.trash.count) · \(bytes(store.queuedBytes))", "trash")
                }
                Section {
                    row("Revisadas", store.stats.reviewed.formatted(), "checklist")
                    row("Guardadas", store.stats.kept.formatted(), "checkmark")
                    row("Favoritas", store.stats.favorited.formatted(), "heart")
                    row("Borradas", store.stats.deleted.formatted(), "trash.slash")
                    row("Por revisar (filtro actual)", store.remaining.formatted(), "tray")
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color.paper.ignoresSafeArea())
            .navigationTitle("Estadísticas").navigationBarTitleDisplayMode(.inline)
        }
    }

    private func bytes(_ b: Int64) -> String { ByteCountFormatter.string(fromByteCount: b, countStyle: .file) }

    private func row(_ t: LocalizedStringKey, _ v: String, _ icon: String) -> some View {
        HStack {
            Label(t, systemImage: icon).foregroundStyle(Color.cocoa)
            Spacer()
            Text(verbatim: v).font(.body.monospacedDigit().bold()).foregroundStyle(Color.cocoa)
        }
    }
}

struct ReviewView: View {
    @EnvironmentObject var store: Store
    @Environment(\.dismiss) private var dismiss
    @State private var deleting = false

    var body: some View {
        NavigationStack {
            ScrollView {
                Text("Toca una foto para quitarla de la cola. Al borrar, iOS te pedirá confirmación y quedarán 30 días en «Eliminado recientemente».")
                    .font(.footnote).foregroundStyle(Color.cocoa.opacity(0.75)).padding(.horizontal)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 100), spacing: 6)], spacing: 6) {
                    ForEach(store.trash, id: \.self) { id in
                        Thumb(id: id).onTapGesture { store.unqueue(id) }.accessibilityIdentifier("review.item")
                    }
                }.padding(8)
            }
            .background(Color.paper.ignoresSafeArea())
            .navigationTitle(Text(verbatim: "\(String(localized: "A borrar")) (\(store.trash.count))")).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() }.accessibilityIdentifier("review.close") }
            }
            .safeAreaInset(edge: .bottom) {
                Button {
                    deleting = true
                    Task {
                        if await store.deleteQueued() { dismiss() }
                        deleting = false
                    }
                } label: { Text(verbatim: deleteTitle) }
                .buttonStyle(MainButtonStyle())
                .disabled(store.trash.isEmpty || deleting)
                .accessibilityIdentifier("review.delete")
                .padding()
            }
        }
    }

    private var deleteTitle: String {
        if deleting { return String(localized: "Borrando…") }
        let size = store.queuedBytes > 0 ? " · " + ByteCountFormatter.string(fromByteCount: store.queuedBytes, countStyle: .file) : ""
        return String(localized: "Borrar \(store.trash.count) elementos") + size
    }
}

struct Thumb: View {
    @EnvironmentObject var store: Store
    let id: String
    var size: CGFloat = 120
    @State private var image: UIImage?

    var body: some View {
        Color.white.aspectRatio(1, contentMode: .fit)
            .overlay { if let image { Image(uiImage: image).resizable().scaledToFill() } }
            .clipShape(RoundedRectangle(cornerRadius: 10))
            .accessibilityElement()
            .accessibilityLabel(Text("Foto"))
            .accessibilityAddTraits(.isButton)
            .onAppear {
                guard let a = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject else { return }
                store.images.requestImage(for: a, targetSize: CGSize(width: size * 2, height: size * 2), contentMode: .aspectFill,
                                          options: store.imageOptions(network: false)) { img, _ in
                    if let img { image = img }
                }
            }
    }
}

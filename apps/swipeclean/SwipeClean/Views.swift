import Photos
import SwiftUI

extension Color {
    static let paper = Color(red: 0.98, green: 0.96, blue: 0.94)
    static let sand = Color(red: 0.92, green: 0.88, blue: 0.84)
    static let rose = Color(red: 0.96, green: 0.62, blue: 0.62)
    static let mint = Color(red: 0.55, green: 0.82, blue: 0.68)
    static let cocoa = Color(red: 0.33, green: 0.22, blue: 0.17)     // texto principal (marrón oscuro)
    static let roseDeep = Color(red: 0.76, green: 0.29, blue: 0.32)  // rosa legible sobre crema
    static let mintDeep = Color(red: 0.15, green: 0.50, blue: 0.35)
    static let lilac = Color(red: 0.55, green: 0.38, blue: 0.75)
}

@main
struct SwipeCleanApp: App {
    @StateObject private var store = Store()
    @StateObject private var scanner = SimilarScanner()
    var body: some Scene {
        WindowGroup {
            RootView().environmentObject(store).environmentObject(scanner)
                .tint(.cocoa)
                .preferredColorScheme(.light) // la paleta es clara: en modo oscuro el título salía blanco sobre crema
        }
    }
}

struct RootView: View {
    @EnvironmentObject var store: Store
    var body: some View {
        ZStack {
            Color.paper.ignoresSafeArea()
            switch store.auth {
            case .authorized, .limited: MainTabs()
            case .notDetermined: PermissionView()
            default: DeniedView()
            }
        }
    }
}

struct PermissionView: View {
    @EnvironmentObject var store: Store
    var body: some View {
        VStack(spacing: 18) {
            Image(systemName: "hand.draw").font(.system(size: 56)).foregroundStyle(Color.roseDeep)
            Text("Swipe Clean").font(.largeTitle.bold()).foregroundStyle(Color.cocoa)
            Text("Desliza a la izquierda para borrar y a la derecha para guardar. Todo ocurre en tu iPhone: la app no tiene conexión a internet.")
                .multilineTextAlignment(.center).foregroundStyle(Color.cocoa.opacity(0.75))
            Button("Permitir acceso a Fotos") { Task { await store.requestAccess() } }
                .buttonStyle(MainButtonStyle()).accessibilityIdentifier("perm.allow")
        }.padding(32)
    }
}

struct DeniedView: View {
    var body: some View {
        VStack(spacing: 16) {
            Text("Sin acceso a Fotos").font(.title2.bold()).foregroundStyle(Color.cocoa)
            Text("Actívalo en Ajustes › Swipe Clean › Fotos › Acceso total.").multilineTextAlignment(.center).foregroundStyle(Color.cocoa.opacity(0.75))
            Button("Abrir Ajustes") {
                if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }
            }.buttonStyle(MainButtonStyle())
        }.padding(32)
    }
}

/// Secciones con la barra de pestañas siempre visible (Similares ya no es una hoja).
struct MainTabs: View {
    @EnvironmentObject var store: Store
    var body: some View {
        TabView(selection: $store.tab) {
            SwipeScreen().tabItem { Label("Deslizar", systemImage: "hand.draw") }.tag(0)
            SimilarView().tabItem { Label("Similares", systemImage: "square.on.square") }.tag(1)
            StatsView().tabItem { Label("Estadísticas", systemImage: "chart.bar.fill") }.tag(2)
        }
    }
}

struct Chip: Identifiable {
    let id: String
    let label: String
    let clear: () -> Void
}

struct SwipeScreen: View {
    enum Sheet: String, Identifiable { case review, filters; var id: String { rawValue } }
    @EnvironmentObject var store: Store
    @AppStorage("hqICloud") private var hq = true
    @State private var sheet: Sheet?
    @State private var full: PHAsset?

    var body: some View {
        NavigationStack {
            VStack(spacing: 8) {
                header
                counters
                stack.frame(maxWidth: .infinity, maxHeight: .infinity)
                controls
                Button { sheet = .review } label: { Text(verbatim: reviewTitle) }
                    .buttonStyle(MainButtonStyle()).disabled(store.trash.isEmpty).accessibilityIdentifier("review.open")
            }
            .padding(.horizontal, 8).padding(.bottom, 6)
            .background(Color.paper.ignoresSafeArea())
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbar }
            .sheet(item: $sheet) { s in
                switch s {
                case .review: ReviewView()
                case .filters: FilterSheet(start: store.filter)
                }
            }
            .fullScreenCover(isPresented: Binding(get: { full != nil }, set: { if !$0 { full = nil } })) {
                if let a = full { FullScreenView(asset: a) { full = nil } }
            }
        }
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .principal) { Text("Swipe Clean").font(.headline).foregroundStyle(Color.cocoa) }
        ToolbarItem(placement: .navigationBarTrailing) {
            Menu {
                Picker("Orden", selection: $store.newestFirst) {
                    Text("Más recientes primero").tag(true)
                    Text("Más antiguas primero").tag(false)
                }
                Toggle("Cargar fotos de iCloud en alta calidad", isOn: $hq)
                Button("Volver a revisar las guardadas", role: .destructive) { store.resetProgress() }
            } label: { Image(systemName: "ellipsis.circle") }
                .accessibilityLabel(Text("Ajustes")).accessibilityIdentifier("settings.open")
        }
    }

    private var reviewTitle: String {
        let base = String(localized: "Revisar y borrar")
        guard !store.trash.isEmpty else { return base }
        let size = store.queuedBytes > 0 ? " · " + ByteCountFormatter.string(fromByteCount: store.queuedBytes, countStyle: .file) : ""
        return "\(base) (\(store.trash.count)\(size))"
    }

    private var header: some View {
        FilterBar(prefix: "", open: { sheet = .filters }) {
            Button { store.tab = 1 } label: { Label("Fotos similares", systemImage: "square.on.square") }
                .buttonStyle(PillStyle(on: false)).accessibilityIdentifier("similar.open")
        }
    }

    private var counters: some View {
        HStack(spacing: 0) {
            counter(store.remaining, "por revisar", .cocoa, "count.remaining")
            counter(store.trash.count, "a borrar", .roseDeep, "count.trash")
            counter(store.keptCount, "guardadas", .mintDeep, "count.kept")
        }
    }

    private func counter(_ n: Int, _ label: LocalizedStringKey, _ c: Color, _ id: String) -> some View {
        HStack(spacing: 4) {
            Text(n.formatted()).font(.subheadline.bold().monospacedDigit()).foregroundStyle(c)
            Text(label).font(.caption.weight(.medium)).foregroundStyle(Color.cocoa.opacity(0.8))
        }
        .lineLimit(1).minimumScaleFactor(0.7)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(label))
        .accessibilityValue(String(n))
        .accessibilityIdentifier(id)
    }

    @ViewBuilder private var stack: some View {
        if let a = store.current {
            CardView(asset: a, hq: hq) { full = a }
                .id(a.localIdentifier)
                .transition(.asymmetric(insertion: .scale(scale: 0.94).combined(with: .opacity), removal: .identity))
        } else if store.loading {
            ProgressView("Cargando fotos…").tint(.cocoa).foregroundStyle(Color.cocoa)
        } else {
            VStack(spacing: 10) {
                Image(systemName: "sparkles").font(.system(size: 44)).foregroundStyle(Color.mintDeep)
                Text("¡Todo revisado!").font(.title3.bold()).foregroundStyle(Color.cocoa)
                Text(store.trash.isEmpty ? LocalizedStringKey("No hay nada pendiente.") : LocalizedStringKey("Pulsa «Revisar y borrar» para terminar."))
                    .multilineTextAlignment(.center).foregroundStyle(Color.cocoa.opacity(0.75))
            }
        }
    }

    private var controls: some View {
        HStack(spacing: store.group == nil ? 18 : 12) {
            roundButton("xmark", .roseDeep, "Borrar", "btn.delete") { store.decide(.delete) }.disabled(store.current == nil)
            roundButton("arrow.uturn.backward", .cocoa, "Deshacer", "btn.undo") { store.undo() }.disabled(!store.canUndo)
            roundButton("heart.fill", .lilac, "Favorita", "btn.favorite") { store.decide(.favorite) }.disabled(store.current == nil)
            if store.group != nil {
                roundButton("forward.end.fill", .cocoa, "Saltar", "btn.skip") { store.skip() }.disabled(store.current == nil)
            }
            roundButton("checkmark", .mintDeep, "Guardar", "btn.keep") { store.decide(.keep) }.disabled(store.current == nil)
        }
    }

    private func roundButton(_ icon: String, _ c: Color, _ label: LocalizedStringKey, _ id: String, _ action: @escaping () -> Void) -> some View {
        Button { withAnimation(.spring(response: 0.35)) { action() } } label: { Image(systemName: icon) }
            .buttonStyle(RoundStyle(color: c))
            .accessibilityLabel(Text(label))
            .accessibilityIdentifier(id)
    }
}

/// Botón «Filtros» + chips del filtro activo; compartido por Deslizar y Similares (mismo filtro).
struct FilterBar<Extra: View>: View {
    @EnvironmentObject var store: Store
    let prefix: String // ids distintos por pestaña
    let open: () -> Void
    @ViewBuilder var extra: Extra

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Button(action: open) { Label("Filtros", systemImage: "line.3.horizontal.decrease") }
                    .buttonStyle(PillStyle(on: !store.filter.isDefault)).accessibilityIdentifier(prefix + "filters.open")
                extra
                Spacer(minLength: 0)
            }
            if !chips.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) { ForEach(chips) { chip($0) } }
                }
            }
        }
    }

    private var chips: [Chip] {
        var out: [Chip] = []
        let f = store.filter
        if prefix.isEmpty, store.group != nil { out.append(Chip(id: "group", label: String(localized: "Grupo similar")) { store.endGroup() }) }
        if f.kind != .all { out.append(Chip(id: "kind", label: f.kind.title) { store.filter.kind = .all }) }
        if f.date != .any { out.append(Chip(id: "date", label: f.dateLabel) { store.filter.date = .any }) }
        if f.albumID != nil {
            out.append(Chip(id: "album", label: f.albumTitle ?? String(localized: "Álbum")) {
                var x = store.filter
                x.albumID = nil
                x.albumTitle = nil
                store.filter = x
            })
        }
        return out
    }

    private func chip(_ c: Chip) -> some View {
        Button(action: c.clear) {
            HStack(spacing: 4) {
                Text(verbatim: c.label)
                Image(systemName: "xmark").font(.caption2.bold())
            }
            .font(.footnote.weight(.semibold)).foregroundStyle(Color.cocoa)
            .padding(.horizontal, 10).padding(.vertical, 5)
            .background(Color.rose.opacity(0.28), in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(prefix + "chip.\(c.id)")
    }

}

struct CardView: View {
    @EnvironmentObject var store: Store
    let asset: PHAsset
    let hq: Bool
    let onTap: () -> Void
    @State private var image: UIImage?
    @State private var inCloud = false
    @State private var drag = CGSize.zero

    var body: some View {
        GeometryReader { geo in
            ZStack {
                RoundedRectangle(cornerRadius: 22).fill(.white)
                if let image {
                    Image(uiImage: image).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 18)).padding(4)
                } else {
                    ProgressView().tint(.cocoa)
                }
                VStack {
                    HStack {
                        if asset.mediaType == .video { badge("video.fill", duration) }
                        if asset.isFavorite { badge("heart.fill", nil) }
                        Spacer()
                        if inCloud { badge("icloud", "iCloud") }
                    }
                    Spacer()
                    if let d = asset.creationDate { badge("calendar", d.formatted(date: .abbreviated, time: .shortened)) }
                }.padding(12)
                stamp("BORRAR", .roseDeep).opacity(Double(-drag.width / 120))
                stamp("GUARDAR", .mintDeep).opacity(Double(drag.width / 120))
                stamp("FAVORITA", .lilac).opacity(Double(-drag.height / 140) - Double(abs(drag.width) / 80))
                if store.group != nil { stamp("SALTAR", .cocoa).opacity(Double(drag.height / 140) - Double(abs(drag.width) / 80)) }
            }
            .shadow(color: .black.opacity(0.10), radius: 12, y: 6)
            .offset(drag)
            .rotationEffect(.degrees(Double(drag.width / 20)))
            .onTapGesture(perform: onTap)
            .gesture(DragGesture()
                .onChanged { drag = $0.translation }
                .onEnded { end($0, geo.size) })
            .onAppear { load(geo.size) }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(asset.mediaType == .video ? Text("Vídeo") : Text("Foto"))
        .accessibilityHint(store.group == nil ? Text("Izquierda: borrar. Derecha: guardar. Arriba: favorita. Toca para verla entera.")
                                              : Text("Izquierda: borrar. Derecha: guardar. Abajo: saltar. Toca para verla entera."))
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("card")
    }

    private var duration: String {
        let s = Int(asset.duration.rounded())
        return String(format: "%d:%02d", s / 60, s % 60)
    }

    private func end(_ v: DragGesture.Value, _ size: CGSize) {
        let w = v.translation.width, h = v.translation.height
        let pw = v.predictedEndTranslation.width, ph = v.predictedEndTranslation.height
        let horizontal = abs(pw) >= abs(ph)
        if horizontal && (w < -110 || pw < -170) { fly(CGSize(width: -size.width * 1.5, height: 0)) { store.decide(.delete) } }
        else if horizontal && (w > 110 || pw > 170) { fly(CGSize(width: size.width * 1.5, height: 0)) { store.decide(.keep) } }
        else if !horizontal && (h < -130 || ph < -220) { fly(CGSize(width: 0, height: -size.height * 1.5)) { store.decide(.favorite) } }
        else if !horizontal && store.group != nil && (h > 130 || ph > 220) { fly(CGSize(width: 0, height: size.height * 1.5)) { store.skip() } }
        else { withAnimation(.spring(response: 0.3, dampingFraction: 0.7)) { drag = .zero } }
    }

    private func fly(_ to: CGSize, then: @escaping () -> Void) {
        withAnimation(.easeIn(duration: 0.18)) { drag = to }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) { withAnimation(.spring(response: 0.35)) { then() } }
    }

    private func load(_ size: CGSize) {
        let scale = UIScreen.main.scale
        let target = CGSize(width: size.width * scale, height: size.height * scale)
        // hq: PhotoKit (Apple) descarga el original del iCloud del propio usuario; la app no tiene código de red propio
        let o = store.imageOptions(network: hq)
        o.progressHandler = { p, _, _, _ in if p < 1 { DispatchQueue.main.async { inCloud = true } } } // solo si de verdad descarga
        store.images.requestImage(for: asset, targetSize: target, contentMode: .aspectFit, options: o) { img, info in
            if let img { image = img } // sin conexión: se queda la versión local (degradada)
            if (info?[PHImageResultIsInCloudKey] as? Bool) == true { inCloud = true }
        }
        store.images.startCachingImages(for: store.upcoming(3), targetSize: target, contentMode: .aspectFit, options: store.imageOptions(network: hq))
    }

    private func badge(_ icon: String, _ text: String?) -> some View {
        HStack(spacing: 4) {
            Image(systemName: icon)
            if let text { Text(verbatim: text) }
        }
        .font(.caption.bold()).foregroundStyle(Color.cocoa)
        .padding(.horizontal, 9).padding(.vertical, 5)
        .background(.ultraThinMaterial, in: Capsule())
    }

    private func stamp(_ text: LocalizedStringKey, _ c: Color) -> some View {
        Text(text).font(.title.weight(.black)).foregroundStyle(c)
            .padding(.horizontal, 14).padding(.vertical, 6)
            .background(.white.opacity(0.7), in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(c, lineWidth: 4))
            .rotationEffect(.degrees(-12))
    }
}

/// Pantalla completa: «Volver», tocar o deslizar abajo para cerrar; pellizca para ampliar.
// shortcut: pinch zoom without panning and no video playback; add both if Andreas asks
struct FullScreenView: View {
    @EnvironmentObject var store: Store
    let asset: PHAsset
    let close: () -> Void
    @AppStorage("hqICloud") private var hq = true
    @State private var image: UIImage?
    @State private var zoom: CGFloat = 1
    @GestureState private var pinch: CGFloat = 1
    @State private var pull: CGFloat = 0

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if let image {
                Image(uiImage: image).resizable().scaledToFit().scaleEffect(zoom * pinch).offset(y: pull)
            } else {
                ProgressView().tint(.white)
            }
            VStack {
                HStack {
                    Button(action: close) {
                        Label("Volver", systemImage: "chevron.left").font(.headline).foregroundStyle(Color.cocoa)
                            .padding(.horizontal, 14).padding(.vertical, 9).background(.white.opacity(0.92), in: Capsule())
                    }
                    .accessibilityLabel(Text("Volver")).accessibilityIdentifier("fullscreen.close")
                    Spacer()
                }
                Spacer()
            }.padding()
        }
        .contentShape(Rectangle())
        .onTapGesture(perform: close)
        .gesture(MagnificationGesture().updating($pinch) { v, s, _ in s = v }.onEnded { zoom = max(1, min(zoom * $0, 5)) })
        .simultaneousGesture(DragGesture()
            .onChanged { if zoom == 1 { pull = max(0, $0.translation.height) } }
            .onEnded { v in if zoom == 1 && v.translation.height > 120 { close() } else { withAnimation { pull = 0 } } })
        .onAppear {
            let b = UIScreen.main.bounds.size, s = UIScreen.main.scale * 1.5
            store.images.requestImage(for: asset, targetSize: CGSize(width: b.width * s, height: b.height * s), contentMode: .aspectFit,
                                      options: store.imageOptions(network: hq)) { img, _ in
                if let img { image = img }
            }
        }
    }
}

struct MainButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline).lineLimit(1).minimumScaleFactor(0.7)
            .padding(.horizontal, 16).frame(maxWidth: .infinity).padding(.vertical, 14)
            .foregroundStyle(enabled ? Color.white : Color.cocoa.opacity(0.6))
            .background(enabled ? Color.roseDeep : Color.sand, in: RoundedRectangle(cornerRadius: 16))
            .opacity(configuration.isPressed ? 0.85 : 1)
    }
}

struct PillStyle: ButtonStyle {
    var on: Bool
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold)).lineLimit(1)
            .foregroundStyle(on ? Color.white : Color.cocoa)
            .padding(.horizontal, 12).padding(.vertical, 7)
            .background(on ? Color.roseDeep : Color.white, in: Capsule())
            .overlay(Capsule().stroke(Color.cocoa.opacity(on ? 0 : 0.15)))
            .opacity(enabled ? (configuration.isPressed ? 0.8 : 1) : 0.45)
    }
}

struct RoundStyle: ButtonStyle {
    var color: Color
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.title3.bold()).foregroundStyle(color)
            .frame(width: 54, height: 54)
            .background(.white, in: Circle())
            .shadow(color: .black.opacity(0.08), radius: 6, y: 3)
            .scaleEffect(configuration.isPressed ? 0.92 : 1)
            .opacity(enabled ? 1 : 0.4)
    }
}

import Photos
import SwiftUI

extension Color {
    static let paper = Color(red: 0.98, green: 0.96, blue: 0.94)
    static let rose = Color(red: 0.96, green: 0.62, blue: 0.62)
    static let mint = Color(red: 0.55, green: 0.82, blue: 0.68)
    static let ink = Color(red: 0.22, green: 0.20, blue: 0.24)
}

@main
struct SwipeCleanApp: App {
    @StateObject private var store = Store()
    var body: some Scene {
        WindowGroup { RootView().environmentObject(store).tint(.ink) }
    }
}

struct RootView: View {
    @EnvironmentObject var store: Store
    var body: some View {
        ZStack {
            Color.paper.ignoresSafeArea()
            switch store.auth {
            case .authorized, .limited: SwipeScreen()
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
            Image(systemName: "hand.draw").font(.system(size: 56)).foregroundStyle(Color.rose)
            Text("Swipe Clean").font(.largeTitle.bold())
            Text("Desliza a la izquierda para borrar y a la derecha para guardar. Todo ocurre en tu iPhone: la app no tiene conexión a internet.")
                .multilineTextAlignment(.center).foregroundStyle(.secondary)
            Button("Permitir acceso a Fotos") { Task { await store.requestAccess() } }
                .buttonStyle(.borderedProminent).controlSize(.large)
        }.padding(32)
    }
}

struct DeniedView: View {
    var body: some View {
        VStack(spacing: 16) {
            Text("Sin acceso a Fotos").font(.title2.bold())
            Text("Actívalo en Ajustes › Swipe Clean › Fotos › Acceso total.").multilineTextAlignment(.center).foregroundStyle(.secondary)
            Button("Abrir Ajustes") { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) }
                .buttonStyle(.borderedProminent)
        }.padding(32)
    }
}

struct SwipeScreen: View {
    @EnvironmentObject var store: Store
    @State private var showReview = false

    var body: some View {
        NavigationStack {
            VStack(spacing: 14) {
                Picker("Filtro", selection: $store.filter) {
                    ForEach(LibraryFilter.allCases) { Text($0.title).tag($0) }
                }.pickerStyle(.segmented)

                HStack {
                    counter("\(store.remaining)", "por revisar", .ink)
                    counter("\(store.trash.count)", "a borrar", .rose)
                    counter("\(store.keptCount)", "guardadas", .mint)
                }

                ZStack {
                    if let a = store.current {
                        CardView(asset: a).id(a.localIdentifier)
                            .transition(.asymmetric(insertion: .scale(scale: 0.94).combined(with: .opacity), removal: .identity))
                    } else {
                        VStack(spacing: 10) {
                            Image(systemName: "sparkles").font(.system(size: 44)).foregroundStyle(Color.mint)
                            Text("¡Todo revisado!").font(.title3.bold())
                            Text(store.trash.isEmpty ? "No hay nada pendiente." : "Pulsa «Revisar y borrar» para terminar.").foregroundStyle(.secondary)
                        }
                    }
                }.frame(maxHeight: .infinity)

                HStack(spacing: 28) {
                    roundButton("xmark", .rose, "Borrar") { store.decide(delete: true) }.disabled(store.current == nil)
                    roundButton("arrow.uturn.backward", .gray, "Deshacer") { store.undo() }.disabled(!store.canUndo)
                    roundButton("heart.fill", .mint, "Guardar") { store.decide(delete: false) }.disabled(store.current == nil)
                }

                Button { showReview = true } label: {
                    Text(store.trash.isEmpty ? "Revisar y borrar" : "Revisar y borrar (\(store.trash.count))").frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent).tint(.rose).controlSize(.large).disabled(store.trash.isEmpty)
            }
            .padding(.horizontal, 20).padding(.bottom, 8)
            .background(Color.paper.ignoresSafeArea())
            .navigationTitle("Swipe Clean").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                Menu {
                    Picker("Orden", selection: $store.newestFirst) {
                        Text("Más recientes primero").tag(true)
                        Text("Más antiguas primero").tag(false)
                    }
                    Button("Volver a revisar las guardadas", role: .destructive) { store.resetProgress() }
                } label: { Image(systemName: "line.3.horizontal.decrease.circle") }
            }
            .sheet(isPresented: $showReview) { ReviewView() }
        }
    }

    private func counter(_ n: String, _ label: String, _ c: Color) -> some View {
        VStack(spacing: 2) {
            Text(n).font(.title3.bold().monospacedDigit()).foregroundStyle(c)
            Text(label).font(.caption).foregroundStyle(.secondary)
        }.frame(maxWidth: .infinity)
    }

    private func roundButton(_ icon: String, _ c: Color, _ label: String, _ action: @escaping () -> Void) -> some View {
        Button { withAnimation(.spring(response: 0.35)) { action() } } label: {
            Image(systemName: icon).font(.title2.bold()).foregroundStyle(c)
                .frame(width: 64, height: 64).background(.white, in: Circle()).shadow(color: .black.opacity(0.08), radius: 8, y: 4)
        }.accessibilityLabel(label)
    }
}

struct CardView: View {
    @EnvironmentObject var store: Store
    let asset: PHAsset
    @State private var image: UIImage?
    @State private var inCloud = false
    @State private var drag = CGSize.zero

    var body: some View {
        GeometryReader { geo in
            ZStack {
                RoundedRectangle(cornerRadius: 28).fill(.white)
                if let image {
                    Image(uiImage: image).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 22)).padding(10)
                } else {
                    ProgressView()
                }
                VStack {
                    HStack {
                        if asset.mediaType == .video { badge("video.fill", duration) }
                        Spacer()
                        if inCloud { badge("icloud", "iCloud") }
                    }
                    Spacer()
                    Text(asset.creationDate?.formatted(date: .abbreviated, time: .shortened) ?? "").font(.caption).foregroundStyle(.secondary)
                }.padding(18)
                stamp("BORRAR", .rose).opacity(Double(-drag.width / 120))
                stamp("GUARDAR", .mint).opacity(Double(drag.width / 120))
            }
            .shadow(color: .black.opacity(0.10), radius: 16, y: 8)
            .offset(drag)
            .rotationEffect(.degrees(Double(drag.width / 20)))
            .gesture(DragGesture()
                .onChanged { drag = $0.translation }
                .onEnded { v in
                    let w = v.predictedEndTranslation.width, h = v.predictedEndTranslation.height
                    if w < -150 { fly(-geo.size.width * 1.5) { store.decide(delete: true) } }
                    else if w > 150 { fly(geo.size.width * 1.5) { store.decide(delete: false) } }
                    else if h < -180 && store.canUndo { drag = .zero; withAnimation(.spring(response: 0.35)) { store.undo() } }
                    else { withAnimation(.spring(response: 0.3, dampingFraction: 0.7)) { drag = .zero } }
                })
            .onAppear { load(geo.size) }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(asset.mediaType == .video ? "Vídeo" : "Foto")
    }

    private var duration: String {
        let s = Int(asset.duration.rounded())
        return String(format: "%d:%02d", s / 60, s % 60)
    }

    private func fly(_ x: CGFloat, then: @escaping () -> Void) {
        withAnimation(.easeIn(duration: 0.18)) { drag.width = x }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.18) { withAnimation(.spring(response: 0.35)) { then() } }
    }

    private func load(_ size: CGSize) {
        let scale = UIScreen.main.scale
        let target = CGSize(width: size.width * scale, height: size.height * scale)
        let o = PHImageRequestOptions()
        o.isNetworkAccessAllowed = false // nunca descarga originales de iCloud
        o.deliveryMode = .opportunistic
        o.resizeMode = .fast
        store.images.requestImage(for: asset, targetSize: target, contentMode: .aspectFit, options: o) { img, info in
            if let img { image = img }
            if (info?[PHImageResultIsInCloudKey] as? Bool) == true { inCloud = true }
        }
        store.images.startCachingImages(for: store.upcoming(3), targetSize: target, contentMode: .aspectFit, options: o)
    }

    private func badge(_ icon: String, _ text: String) -> some View {
        Label(text, systemImage: icon).font(.caption.bold()).padding(.horizontal, 10).padding(.vertical, 5)
            .background(.ultraThinMaterial, in: Capsule())
    }

    private func stamp(_ text: String, _ c: Color) -> some View {
        Text(text).font(.title.weight(.black)).foregroundStyle(c)
            .padding(.horizontal, 14).padding(.vertical, 6)
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(c, lineWidth: 4))
            .rotationEffect(.degrees(-12))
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
                    .font(.footnote).foregroundStyle(.secondary).padding(.horizontal)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 100), spacing: 6)], spacing: 6) {
                    ForEach(store.trash, id: \.self) { id in
                        Thumb(id: id).onTapGesture { store.unqueue(id) }
                    }
                }.padding(8)
            }
            .background(Color.paper.ignoresSafeArea())
            .navigationTitle("A borrar (\(store.trash.count))").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } }
            }
            .safeAreaInset(edge: .bottom) {
                Button {
                    deleting = true
                    Task {
                        if await store.deleteQueued() { dismiss() }
                        deleting = false
                    }
                } label: {
                    Text(deleting ? "Borrando…" : "Borrar \(store.trash.count) elementos").frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent).tint(.rose).controlSize(.large)
                .disabled(store.trash.isEmpty || deleting).padding()
            }
        }
    }
}

struct Thumb: View {
    @EnvironmentObject var store: Store
    let id: String
    @State private var image: UIImage?

    var body: some View {
        Color.white.aspectRatio(1, contentMode: .fit)
            .overlay { if let image { Image(uiImage: image).resizable().scaledToFill() } }
            .clipShape(RoundedRectangle(cornerRadius: 10))
            .onAppear {
                guard let a = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject else { return }
                let o = PHImageRequestOptions()
                o.isNetworkAccessAllowed = false
                o.deliveryMode = .opportunistic
                store.images.requestImage(for: a, targetSize: CGSize(width: 240, height: 240), contentMode: .aspectFill, options: o) { img, _ in
                    if let img { image = img }
                }
            }
    }
}

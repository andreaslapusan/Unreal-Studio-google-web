import Photos
import UIKit
import Vision

struct SimilarGroup: Identifiable {
    let id: String     // id de la primera foto
    let ids: [String]  // la mejor primero
}

/// Huella guardada en disco para no reanalizar fotos ya vistas.
struct PrintEntry: Codable {
    var v: Data?       // VNFeaturePrintObservation archivada (nil si Vision falló)
    var h: [Float]     // 16x16 en grises, sin la media (respaldo y duplicados casi exactos)
    var s: Double      // nitidez (varianza del laplaciano)
}

private final class ImageBox { var cg: CGImage? }

/// Grupos de fotos parecidas, calculados en el iPhone con Vision. Nada sale del dispositivo.
@MainActor
final class SimilarScanner: ObservableObject {
    @Published private(set) var groups: [SimilarGroup] = []
    @Published private(set) var progress = 0.0
    @Published private(set) var running = false
    @Published private(set) var scanned = false
    @Published private(set) var summary = ""   // recuentos y distancias mínimas del último análisis (calibración)
    private var task: Task<Void, Never>?

    func scan(_ filter: FilterState, skip: Set<String>) {
        guard !running else { return }
        running = true
        progress = 0
        task = Task.detached(priority: .utility) {
            let found = SimilarScanner.findGroups(filter, skip: skip, summary: { s in Task { @MainActor in self.summary = s } }) { p in
                Task { @MainActor in self.progress = p }
            }
            await self.finish(found)
        }
    }

    func cancel() {
        task?.cancel()
        task = nil
        running = false
    }

    func remove(_ id: String) { groups.removeAll { $0.id == id } }

    private func finish(_ g: [SimilarGroup]?) {
        guard running else { return }
        if let g { groups = g; scanned = true }
        running = false
    }

    // Distancias de partida, sin calibrar con una biblioteca real (revisión 2 de la huella, iOS 17+).
    nonisolated static let visionLimitV2: Float = 0.6
    nonisolated static let visionLimitV1: Float = 18
    nonisolated static let exactLimit: Float = 0.04
    nonisolated static let fallbackLimit: Float = 0.09

    nonisolated static func findGroups(_ filter: FilterState, skip: Set<String>, summary: @Sendable (String) -> Void = { _ in },
                                  progress: @escaping @Sendable (Double) -> Void) -> [SimilarGroup]? {
        var assets: [PHAsset] = []
        filter.fetch(newestFirst: false).enumerateObjects { a, _, _ in
            if a.mediaType == .image, a.creationDate != nil, !skip.contains(a.localIdentifier) { assets.append(a) }
        }
        assets.sort { $0.creationDate! < $1.creationDate! }

        // Solo vecinas hechas con menos de 60 s de diferencia.
        // shortcut: burst members are only matched through this 60 s window, not by burstIdentifier
        var pairs: [(Int, Int)] = []
        for i in assets.indices {
            var j = i - 1
            while j >= 0, i - j <= 30, assets[i].creationDate!.timeIntervalSince(assets[j].creationDate!) <= 60 {
                pairs.append((j, i))
                j -= 1
            }
        }
        let need = Array(Set(pairs.flatMap { [$0.0, $0.1] })).sorted()

        var cache = loadCache()
        var prints: [String: VNFeaturePrintObservation] = [:]
        let manager = PHImageManager.default()
        let o = PHImageRequestOptions()
        o.isSynchronous = true
        o.isNetworkAccessAllowed = false
        o.deliveryMode = .highQualityFormat
        o.resizeMode = .fast
        for (k, i) in need.enumerated() {
            if Task.isCancelled { return nil }
            let id = assets[i].localIdentifier
            autoreleasepool {
                if cache[id] == nil {
                    let box = ImageBox()
                    manager.requestImage(for: assets[i], targetSize: CGSize(width: 256, height: 256), contentMode: .aspectFit, options: o) { img, _ in
                        box.cg = img?.cgImage
                    }
                    if let cg = box.cg { cache[id] = makeEntry(cg) }
                }
                if let v = cache[id]?.v, let p = try? NSKeyedUnarchiver.unarchivedObject(ofClass: VNFeaturePrintObservation.self, from: v) {
                    prints[id] = p
                }
            }
            if k % 10 == 0 { progress(Double(k) / Double(max(need.count, 1))) }
        }
        saveCache(cache)
        progress(1)

        var parent = Array(assets.indices)
        func root(_ x: Int) -> Int {
            var x = x
            while parent[x] != x { parent[x] = parent[parent[x]]; x = parent[x] }
            return x
        }
        var minV = Float.infinity, minH = Float.infinity
        for (a, b) in pairs {
            let ia = assets[a].localIdentifier, ib = assets[b].localIdentifier
            guard let ea = cache[ia], let eb = cache[ib] else { continue }
            let hd = hashDistance(ea.h, eb.h)
            minH = min(minH, hd)
            var close = hd < exactLimit
            if !close {
                if let pa = prints[ia], let pb = prints[ib] {
                    var dist: Float = 0
                    if (try? pa.computeDistance(&dist, to: pb)) != nil {
                        minV = min(minV, dist)
                        close = dist < (pa.requestRevision == 1 ? visionLimitV1 : visionLimitV2)
                    }
                } else {
                    close = hd < fallbackLimit // Vision no disponible: comparación de píxeles algo más laxa
                }
            }
            if close {
                let ra = root(a), rb = root(b)
                if ra != rb { parent[ra] = rb }
            }
        }

        let entries = need.filter { cache[assets[$0].localIdentifier] != nil }.count
        summary("\(assets.count) · \(pairs.count) · \(entries)/\(need.count) · \(prints.count) · v\(minV) · h\(minH)")
        var buckets: [Int: [Int]] = [:]
        for i in assets.indices { buckets[root(i), default: []].append(i) }
        // shortcut: best = sharpness + favorite + resolution; face-quality and iOS 18 aesthetics scores not used yet
        func score(_ i: Int) -> Double {
            let a = assets[i]
            return (cache[a.localIdentifier]?.s ?? 0) * 1000 + (a.isFavorite ? 1_000_000 : 0) + Double(a.pixelWidth * a.pixelHeight) / 1e8
        }
        return buckets.values.filter { $0.count > 1 }
            .sorted { $0[0] > $1[0] } // más recientes primero
            .map { idx in
                let ids = idx.sorted { score($0) > score($1) }.map { assets[$0].localIdentifier }
                return SimilarGroup(id: ids[0], ids: ids)
            }
    }

    nonisolated static func makeEntry(_ cg: CGImage) -> PrintEntry {
        let req = VNGenerateImageFeaturePrintRequest()
        #if targetEnvironment(simulator)
        req.usesCPUOnly = true // el simulador no tiene Neural Engine
        #endif
        try? VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
        let v = req.results?.first.flatMap { try? NSKeyedArchiver.archivedData(withRootObject: $0, requiringSecureCoding: true) }
        let g16 = gray(cg, 16)
        let mean = g16.reduce(0, +) / Float(max(g16.count, 1))
        return PrintEntry(v: v, h: g16.map { $0 - mean }, s: sharpness(gray(cg, 64), 64))
    }

    nonisolated static func gray(_ cg: CGImage, _ n: Int) -> [Float] {
        var px = [UInt8](repeating: 0, count: n * n)
        let drawn = px.withUnsafeMutableBytes { buf -> Bool in
            guard let ctx = CGContext(data: buf.baseAddress, width: n, height: n, bitsPerComponent: 8, bytesPerRow: n,
                                      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
            ctx.interpolationQuality = .medium
            ctx.draw(cg, in: CGRect(x: 0, y: 0, width: n, height: n))
            return true
        }
        return drawn ? px.map { Float($0) / 255 } : []
    }

    nonisolated static func sharpness(_ g: [Float], _ n: Int) -> Double {
        guard n > 2, g.count == n * n else { return 0 }
        var sum = 0.0, sq = 0.0, c = 0.0
        for y in 1..<(n - 1) {
            for x in 1..<(n - 1) {
                let i = y * n + x
                let l = Double(4 * g[i]) - Double(g[i - 1] + g[i + 1] + g[i - n] + g[i + n])
                sum += l
                sq += l * l
                c += 1
            }
        }
        return sq / c - (sum / c) * (sum / c)
    }

    nonisolated static func hashDistance(_ a: [Float], _ b: [Float]) -> Float {
        guard a.count == b.count, !a.isEmpty else { return .infinity }
        var s: Float = 0
        for i in a.indices { let d = a[i] - b[i]; s += d * d }
        return (s / Float(a.count)).squareRoot()
    }

    nonisolated static var cacheURL: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("similar-v1.plist")
    }

    nonisolated static func loadCache() -> [String: PrintEntry] {
        (try? Data(contentsOf: cacheURL)).flatMap { try? PropertyListDecoder().decode([String: PrintEntry].self, from: $0) } ?? [:]
    }

    nonisolated static func saveCache(_ c: [String: PrintEntry]) {
        let e = PropertyListEncoder()
        e.outputFormat = .binary
        try? e.encode(c).write(to: cacheURL, options: .atomic)
    }
}

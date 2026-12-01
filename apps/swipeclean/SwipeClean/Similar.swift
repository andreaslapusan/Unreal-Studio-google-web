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

/// Marca de cancelación legible desde los hilos de trabajo (Task.isCancelled no llega a ellos).
final class CancelFlag: @unchecked Sendable {
    private let lock = NSLock()
    private var value = false
    var isSet: Bool { lock.lock(); defer { lock.unlock() }; return value }
    func set() { lock.lock(); value = true; lock.unlock() }
}

/// Grupos de fotos parecidas, calculados en el iPhone con Vision. Nada sale del dispositivo.
@MainActor
final class SimilarScanner: ObservableObject {
    @Published private(set) var groups: [SimilarGroup] = []
    @Published private(set) var progress = 0.0
    @Published private(set) var eta: TimeInterval?   // segundos restantes estimados (nil hasta tener ritmo)
    @Published private(set) var running = false
    @Published private(set) var scanned = false
    private(set) var debug = "" // solo para los UI tests (accessibilityValue), no se muestra
    private var task: Task<Void, Never>?
    private var flag = CancelFlag()
    private var bgTask: UIBackgroundTaskIdentifier = .invalid
    private static let pendingKey = "similar.pending" // análisis empezado y no terminado: se reanuda al volver

    var interrupted: Bool { UserDefaults.standard.bool(forKey: Self.pendingKey) }

    init() {
        let nc = NotificationCenter.default
        nc.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.enteredBackground() }
        }
        nc.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.endBackground() }
        }
    }

    func scan(_ filter: FilterState, skip: Set<String>) {
        guard !running else { return }
        running = true
        progress = 0
        eta = nil
        UserDefaults.standard.set(true, forKey: Self.pendingKey)
        UIApplication.shared.isIdleTimerDisabled = true // pantalla encendida solo mientras analiza
        let f = CancelFlag()
        flag = f
        task = Task.detached(priority: .utility) {
            let found = SimilarScanner.findGroups(filter, skip: skip, cancelled: f, debug: { d in Task { @MainActor in self.debug = d } }) { p, e in
                Task { @MainActor in self.progress = p; self.eta = e }
            }
            await self.finish(found, f)
        }
    }

    func cancel() {
        flag.set()
        task = nil
        UserDefaults.standard.set(false, forKey: Self.pendingKey)
        stop()
    }

    func remove(_ id: String) { groups.removeAll { $0.id == id } }

    /// Quita de los grupos las fotos ya en cola o que ya no existen; un grupo con 1 foto desaparece (nunca huecos en blanco).
    func prune(queued: Set<String>) {
        drop(queued)
        let all = groups.flatMap(\.ids)
        guard !all.isEmpty else { return }
        Task.detached(priority: .userInitiated) {
            var alive = Set<String>()
            PHAsset.fetchAssets(withLocalIdentifiers: all, options: nil).enumerateObjects { a, _, _ in alive.insert(a.localIdentifier) }
            let gone = Set(all).subtracting(alive)
            await self.drop(gone)
        }
    }

    private func drop(_ gone: Set<String>) {
        guard !gone.isEmpty else { return }
        groups = groups.compactMap { g in
            let ids = g.ids.filter { !gone.contains($0) }
            return ids.count > 1 ? SimilarGroup(id: g.id, ids: ids) : nil
        }
    }

    private func finish(_ g: [SimilarGroup]?, _ f: CancelFlag) {
        guard running, f === flag else { return } // un análisis cancelado no cierra el siguiente
        if let g {
            groups = g
            scanned = true
            UserDefaults.standard.set(false, forKey: Self.pendingKey)
        }
        stop()
    }

    private func stop() {
        running = false
        UIApplication.shared.isIdleTimerDisabled = false
        endBackground()
    }

    // En segundo plano iOS da unos segundos/minutos más; lo hecho ya está guardado y se reanuda al volver.
    private func enteredBackground() {
        guard running, bgTask == .invalid else { return }
        bgTask = UIApplication.shared.beginBackgroundTask(withName: "similar") { [weak self] in
            MainActor.assumeIsolated { self?.endBackground() }
        }
    }

    private func endBackground() {
        guard bgTask != .invalid else { return }
        UIApplication.shared.endBackgroundTask(bgTask)
        bgTask = .invalid
    }

    // Revisión 1.3 (1-dic): en una fototeca real de 19k fotos 0.6 daba 11k grupos; ahora solo casi duplicadas.
    nonisolated static let visionLimitV2: Float = 0.4
    nonisolated static let visionLimitV1: Float = 12
    nonisolated static let exactLimit: Float = 0.04  // píxeles 16x16 casi iguales…
    nonisolated static let exactRel: Float = 0.12    // …y también relativos al contraste (fotos oscuras o planas no cuentan)
    nonisolated static let nearHashRel: Float = 0.6  // el encuadre debe parecerse siempre, aunque Vision diga que sí
    nonisolated static let fallbackRel: Float = 0.2  // sin Vision: solo píxeles muy parecidos
    nonisolated static let farFactor: Float = 0.5    // a más de 30 s solo distancias muy bajas (no la misma escena otro rato)
    nonisolated static let farSeconds: TimeInterval = 30
    nonisolated static let pairStrict: Float = 0.3   // grupo de solo 2 fotos con >30 s: distancia Vision < 30 % del límite
    nonisolated static let docWords = 8              // texto con ≥8 palabras = documento/página…
    nonisolated static let samePageMin: Float = 0.5    // …y dos páginas solo se agrupan si comparten ≥50 % de las palabras
    nonisolated static let textSide: CGFloat = 1024
    nonisolated static let farHashRel: Float = 0.35
    nonisolated static let window: TimeInterval = 3 * 3600 // solo se comparan fotos hechas con ±3 h de diferencia…
    nonisolated static let maxNeighbors = 8                // …y como mucho con las 8 anteriores
    nonisolated static let workers = 4
    nonisolated static let thumbSide: CGFloat = 160

    nonisolated static func findGroups(_ filter: FilterState, skip: Set<String>, cancelled: CancelFlag, debug: @Sendable (String) -> Void = { _ in },
                                       progress: @escaping @Sendable (Double, TimeInterval?) -> Void) -> [SimilarGroup]? {
        var assets: [PHAsset] = [], screenshots = 0
        filter.fetch(newestFirst: false).enumerateObjects { a, _, _ in
            guard a.mediaType == .image, a.creationDate != nil, !skip.contains(a.localIdentifier) else { return }
            // Capturas fuera: misma interfaz = huellas casi iguales aunque el contenido (chats, órdenes…) sea distinto.
            if a.mediaSubtypes.contains(.photoScreenshot) { screenshots += 1 } else { assets.append(a) }
        }
        assets.sort { $0.creationDate! < $1.creationDate! }

        // shortcut: only time-adjacent photos are compared (±3 h, max 8 back); similar shots days apart are missed
        var pairs: [(Int, Int)] = []
        for i in assets.indices {
            var j = i - 1
            while j >= 0, i - j <= maxNeighbors, assets[i].creationDate!.timeIntervalSince(assets[j].creationDate!) <= window {
                pairs.append((j, i))
                j -= 1
            }
        }
        var needSet = Set<Int>()
        for (a, b) in pairs { needSet.insert(a); needSet.insert(b) }

        var cache: [String: PrintEntry] = loadCache(cacheURL)
        // Primero las que faltan (lentas), luego las ya guardadas (rápidas): la estimación de tiempo no se queda corta.
        let need = needSet.sorted { (cache[assets[$0].localIdentifier] == nil ? 0 : 1, $0) < (cache[assets[$1].localIdentifier] == nil ? 0 : 1, $1) }
        let missing = need.filter { cache[assets[$0].localIdentifier] == nil }.count

        let manager = PHImageManager.default()
        let o = PHImageRequestOptions()
        o.isSynchronous = true
        o.isNetworkAccessAllowed = false
        o.deliveryMode = .fastFormat // miniatura local: no descodifica el original ni espera a iCloud
        o.resizeMode = .fast
        let size = CGSize(width: thumbSide, height: thumbSide)
        let hq = PHImageRequestOptions() // respaldo si no hay miniatura local útil
        hq.isSynchronous = true
        hq.isNetworkAccessAllowed = false
        hq.deliveryMode = .highQualityFormat
        hq.resizeMode = .fast
        var minSide = Int.max, fallbacks = 0, fastMax = 0

        let lock = NSLock()
        var next = 0, done = 0, computed = 0
        var fresh: [String: PrintEntry] = [:]   // aún sin escribir a disco
        var added: [String: PrintEntry] = [:]
        var prints: [String: VNFeaturePrintObservation] = [:]
        let start = Date()
        DispatchQueue.concurrentPerform(iterations: workers) { _ in
            while true {
                lock.lock()
                let k = next
                next += 1
                let cached = k < need.count ? cache[assets[need[k]].localIdentifier] : nil
                lock.unlock()
                if k >= need.count || cancelled.isSet { return }
                let a = assets[need[k]]
                var entry = cached, fp: VNFeaturePrintObservation?
                autoreleasepool {
                    if let v = cached?.v {
                        fp = try? NSKeyedUnarchiver.unarchivedObject(ofClass: VNFeaturePrintObservation.self, from: v)
                    } else if cached == nil {
                        let box = ImageBox()
                        manager.requestImage(for: a, targetSize: size, contentMode: .aspectFit, options: o) { img, _ in box.cg = img?.cgImage }
                        let fastSide = box.cg.map { max($0.width, $0.height) } ?? 0
                        lock.lock(); fastMax = max(fastMax, fastSide); lock.unlock()
                        if fastSide < 60 { // shortcut: below 60 px Vision is unreliable; the HQ fallback is slow but rare on device
                            lock.lock(); fallbacks += 1; lock.unlock()
                            manager.requestImage(for: a, targetSize: size, contentMode: .aspectFit, options: hq) { img, _ in if let c = img?.cgImage { box.cg = c } }
                        }
                        if let cg = box.cg {
                            lock.lock(); minSide = min(minSide, max(cg.width, cg.height)); lock.unlock()
                            (entry, fp) = makeEntry(cg)
                        }
                    }
                }
                lock.lock()
                done += 1
                if cached == nil {
                    computed += 1
                    if let entry { fresh[a.localIdentifier] = entry; added[a.localIdentifier] = entry }
                    if fresh.count >= 100 { appendCache(fresh, cacheURL); fresh = [:] } // guardado incremental: se reanuda aquí
                }
                if let fp { prints[a.localIdentifier] = fp }
                if done % 10 == 0 {
                    let t = Date().timeIntervalSince(start)
                    let left = Double(max(missing - computed, 0)) * t / Double(max(computed, 1)) + Double(need.count - done) * 0.0005
                    progress(0.9 * Double(done) / Double(max(need.count, 1)), computed >= 20 || missing == 0 ? left : nil)
                }
                lock.unlock()
            }
        }
        appendCache(fresh, cacheURL)
        if cancelled.isSet { return nil }
        cache.merge(added) { _, b in b }

        var minV = Float.infinity, minFar = Float.infinity, minH = Float.infinity, minFarH = Float.infinity
        var maxOkV: Float = 0, maxOkN: Float = 0, minNoV = Float.infinity
        var cands: [(a: Int, b: Int, r: Float)] = [] // r = distancia Vision / límite (0 = casi idénticas por píxeles)
        for (a, b) in pairs {
            let ia = assets[a].localIdentifier, ib = assets[b].localIdentifier
            guard let ea = cache[ia], let eb = cache[ib] else { continue }
            let hd = hashDistance(ea.h, eb.h)
            let nd = hd / max(rms(ea.h), rms(eb.h), 0.02)
            let far = assets[b].creationDate!.timeIntervalSince(assets[a].creationDate!) > farSeconds
            if far { minFarH = min(minFarH, nd) } else { minH = min(minH, nd) }
            var close = hd < exactLimit && nd < exactRel, r: Float = 0
            if !close, nd < (far ? farHashRel : nearHashRel) {
                if let pa = prints[ia], let pb = prints[ib] {
                    var dist: Float = 0
                    if (try? pa.computeDistance(&dist, to: pb)) != nil {
                        if far { minFar = min(minFar, dist) } else { minV = min(minV, dist) }
                        r = dist / (pa.requestRevision == 1 ? visionLimitV1 : visionLimitV2)
                        close = r < (far ? farFactor : 1)
                        if close { maxOkV = max(maxOkV, dist) } else { minNoV = min(minNoV, dist) }
                    }
                } else if !far {
                    close = nd < fallbackRel
                }
            }
            if close {
                maxOkN = max(maxOkN, nd)
                cands.append((a, b, r))
            }
        }

        // Documentos: páginas distintas se parecen mucho en miniatura; solo se agrupan si el texto es casi el mismo.
        let docIdx = Array(Set(cands.flatMap { [$0.a, $0.b] })).sorted()
        guard let texts = readTexts(docIdx.map { assets[$0] }, cancelled: cancelled, progress: progress) else { return nil }
        progress(1, 0)
        var parent = Array(assets.indices)
        func root(_ x: Int) -> Int {
            var x = x
            while parent[x] != x { parent[x] = parent[parent[x]]; x = parent[x] }
            return x
        }
        var ratio: [Int: Float] = [:], docCut = 0
        for c in cands {
            guard samePage(texts[assets[c.a].localIdentifier], texts[assets[c.b].localIdentifier]) else { docCut += 1; continue }
            ratio[c.a * assets.count + c.b] = c.r
            let ra = root(c.a), rb = root(c.b)
            if ra != rb { parent[ra] = rb }
        }

        var buckets: [Int: [Int]] = [:]
        for i in assets.indices { buckets[root(i), default: []].append(i) }
        // Solo 2 fotos y separadas >30 s: misma escena otro rato salvo que sean casi idénticas.
        var pairCut = 0
        for (k, idx) in buckets where idx.count == 2 {
            let x = idx.min()!, y = idx.max()!
            if assets[y].creationDate!.timeIntervalSince(assets[x].creationDate!) > farSeconds,
               (ratio[x * assets.count + y] ?? 1) >= pairStrict { buckets[k] = nil; pairCut += 1 }
        }
        let docs = texts.values.filter { $0.count >= docWords }.count
        debug("a\(assets.count) sc\(screenshots) p\(pairs.count) n\(need.count) c\(added.count) f\(prints.count) fb\(fallbacks) fm\(fastMax) s\(minSide) v\(minV) vf\(minFar) vok\(maxOkV) vno\(minNoV) nh\(minH) nf\(minFarH) nok\(maxOkN) e\(cands.count) t\(texts.count) d\(docs) dx\(docCut) px\(pairCut)")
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

    /// Dos fotos con texto (≥8 palabras cada una) solo cuentan como la misma si comparten la mayoría de palabras.
    /// Si una parece documento y de la otra no hay texto (sin leer o vacío), no se agrupan a ciegas.
    nonisolated static func samePage(_ x: [String]?, _ y: [String]?) -> Bool {
        let dx = (x?.count ?? 0) >= docWords, dy = (y?.count ?? 0) >= docWords
        if dx != dy { return (dx ? y : x).map { !$0.isEmpty } ?? false }
        guard dx, let x, let y else { return true }
        let sx = Set(x), inter = sx.intersection(y).count
        return Float(inter) / Float(max(sx.count + y.count - inter, 1)) >= samePageMin
    }

    /// Palabras de cada foto candidata (OCR rápido en el iPhone), con caché propia en similar-text-v1.bin.
    nonisolated static func readTexts(_ list: [PHAsset], cancelled: CancelFlag,
                                      progress: @escaping @Sendable (Double, TimeInterval?) -> Void) -> [String: [String]]? {
        var texts: [String: [String]] = loadCache(textURL)
        let todo = list.filter { texts[$0.localIdentifier] == nil }
        let o = PHImageRequestOptions()
        o.isSynchronous = true
        o.isNetworkAccessAllowed = false
        o.deliveryMode = .highQualityFormat
        o.resizeMode = .fast
        // Fotos en iCloud (almacenamiento optimizado): sin imagen local útil se pide a iCloud vía PhotoKit, solo estos candidatos.
        let net = PHImageRequestOptions()
        net.isSynchronous = true
        net.isNetworkAccessAllowed = true
        net.deliveryMode = .highQualityFormat
        net.resizeMode = .fast
        let side = CGSize(width: textSide, height: textSide)
        let lock = NSLock(), start = Date()
        var next = 0, fresh: [String: [String]] = [:]
        DispatchQueue.concurrentPerform(iterations: workers) { _ in
            while true {
                lock.lock()
                let k = next
                next += 1
                lock.unlock()
                if k >= todo.count || cancelled.isSet { return }
                var w: [String]?
                autoreleasepool {
                    let box = ImageBox()
                    PHImageManager.default().requestImage(for: todo[k], targetSize: side, contentMode: .aspectFit, options: o) { img, _ in box.cg = img?.cgImage }
                    if box.cg.map({ max($0.width, $0.height) < 500 }) ?? true { // nada local o miniatura degradada
                        PHImageManager.default().requestImage(for: todo[k], targetSize: side, contentMode: .aspectFit, options: net) { img, _ in
                            if let c = img?.cgImage { box.cg = c }
                        }
                    }
                    w = box.cg.map(words) // sin imagen ni en iCloud no se guarda: se reintenta en el próximo análisis
                }
                lock.lock()
                if let w { fresh[todo[k].localIdentifier] = w; texts[todo[k].localIdentifier] = w }
                if fresh.count >= 100 { appendCache(fresh, textURL); fresh = [:] }
                if k % 10 == 0 {
                    let t = Date().timeIntervalSince(start)
                    progress(0.9 + 0.1 * Double(k) / Double(todo.count), Double(todo.count - k) * t / Double(max(k, 1)))
                }
                lock.unlock()
            }
        }
        appendCache(fresh, textURL)
        return cancelled.isSet ? nil : texts
    }

    nonisolated static func words(_ cg: CGImage) -> [String] {
        let req = VNRecognizeTextRequest()
        req.recognitionLevel = .fast
        req.usesLanguageCorrection = false
        #if targetEnvironment(simulator)
        req.usesCPUOnly = true
        #endif
        try? VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
        let text = (req.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ").lowercased()
        return Set(text.split { !$0.isLetter && !$0.isNumber }.map(String.init).filter { $0.count >= 3 }).sorted()
    }

    nonisolated static func makeEntry(_ cg: CGImage) -> (PrintEntry, VNFeaturePrintObservation?) {
        let req = VNGenerateImageFeaturePrintRequest()
        #if targetEnvironment(simulator)
        req.usesCPUOnly = true // el simulador no tiene Neural Engine
        #endif
        try? VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
        let obs = req.results?.first
        let v = obs.flatMap { try? NSKeyedArchiver.archivedData(withRootObject: $0, requiringSecureCoding: true) }
        let g16 = gray(cg, 16)
        let mean = g16.reduce(0, +) / Float(max(g16.count, 1))
        return (PrintEntry(v: v, h: g16.map { $0 - mean }, s: sharpness(gray(cg, 64), 64)), obs)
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

    nonisolated static func rms(_ a: [Float]) -> Float { // la huella ya va sin media: rms = contraste
        a.isEmpty ? 0 : (a.reduce(0) { $0 + $1 * $1 } / Float(a.count)).squareRoot()
    }

    // Caché en bloques añadidos al final: [UInt32 longitud][plist binario con un lote de huellas]…
    nonisolated static var cacheURL: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("similar-v2.bin")
    }

    nonisolated static var textURL: URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("similar-text-v1.bin")
    }

    nonisolated static func loadCache<T: Codable>(_ url: URL) -> [String: T] {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        try? FileManager.default.removeItem(at: caches.appendingPathComponent("similar-v1.plist")) // huellas antiguas a 256 px
        guard let d = try? Data(contentsOf: url) else { return [:] }
        let dec = PropertyListDecoder()
        var out: [String: T] = [:], i = 0
        while i + 4 <= d.count {
            let n = (0..<4).reduce(0) { $0 | Int(d[d.startIndex + i + $1]) << (8 * $1) }
            guard i + 4 + n <= d.count,
                  let chunk = try? dec.decode([String: T].self, from: d.subdata(in: (d.startIndex + i + 4)..<(d.startIndex + i + 4 + n)))
            else { break }
            out.merge(chunk) { _, b in b }
            i += 4 + n
        }
        if i < d.count, let h = try? FileHandle(forWritingTo: url) { // cola a medias (app cerrada al escribir)
            try? h.truncate(atOffset: UInt64(i))
            try? h.close()
        }
        return out
    }

    nonisolated static func appendCache<T: Codable>(_ c: [String: T], _ url: URL) {
        let e = PropertyListEncoder()
        e.outputFormat = .binary
        guard !c.isEmpty, let body = try? e.encode(c) else { return }
        var rec = Data((0..<4).map { UInt8((body.count >> (8 * $0)) & 0xff) })
        rec.append(body)
        if let h = try? FileHandle(forWritingTo: url) {
            _ = try? h.seekToEnd()
            try? h.write(contentsOf: rec)
            try? h.close()
        } else {
            try? rec.write(to: url, options: .atomic)
        }
    }
}

import Photos
import SwiftUI

enum Decision: String, Codable { case keep, delete, favorite }
struct Step: Codable { let id: String; let action: Decision }
struct Stats: Codable { var reviewed = 0, kept = 0, favorited = 0, deleted = 0, freedBytes: Int64 = 0 }

/// Estado de la revisión. Todo vive en el iPhone (UserDefaults); no hay código de red.
@MainActor
final class Store: ObservableObject {
    @Published var auth = PHPhotoLibrary.authorizationStatus(for: .readWrite)
    @Published private(set) var current: PHAsset?
    @Published private(set) var remaining = 0
    @Published private(set) var loading = false
    @Published private(set) var trash: [String]          // localIdentifiers en cola para borrar
    @Published private(set) var keptCount: Int
    @Published private(set) var history: [Step]          // persistente: sobrevive a cambios de filtro y reinicios
    @Published private(set) var stats: Stats
    @Published private(set) var queuedBytes: Int64 = 0
    @Published private(set) var group: [String]?         // deslizar dentro de un grupo de similares
    @Published var filter: FilterState { didSet { if filter != oldValue { save(); reload() } } }
    @Published var newestFirst: Bool { didSet { if newestFirst != oldValue { save(); reload() } } }
    @Published var tab = 0                               // 0 deslizar · 1 similares · 2 estadísticas
    private(set) var similarKept: Set<String>            // «Guardar todas» en Similares: no vuelven a agruparse

    let images = PHCachingImageManager()
    private var kept: Set<String>
    private var trashSet: Set<String>
    private var fetch = PHFetchResult<PHAsset>()
    private var index = 0
    private var fronts: [PHAsset] = []                    // fotos devueltas por «Deshacer», se muestran primero
    private var skipped: Set<String> = []                 // «Saltar»: sin decidir, vuelven al recargar
    private var loadToken = 0
    private var bytesToken = 0
    private var sizeCache: [String: Int64] = [:]
    private let d = UserDefaults.standard
    static let historyLimit = 200

    init() {
        let d = UserDefaults.standard
        if CommandLine.arguments.contains("-uitestReset"), let b = Bundle.main.bundleIdentifier { d.removePersistentDomain(forName: b) }
        let k = Set(d.stringArray(forKey: "kept") ?? []), t = d.stringArray(forKey: "trash") ?? []
        kept = k
        trash = t
        trashSet = Set(t)
        keptCount = k.count
        similarKept = Set(d.stringArray(forKey: "similarKept") ?? [])
        history = Self.decode([Step].self, d.data(forKey: "history")) ?? []
        stats = Self.decode(Stats.self, d.data(forKey: "stats")) ?? Stats()
        filter = Self.decode(FilterState.self, d.data(forKey: "filterState")) ?? FilterState()
        newestFirst = d.object(forKey: "newestFirst") as? Bool ?? true
        images.allowsCachingHighQualityImages = false
        if hasAccess { reload() }
        refreshQueuedBytes()
    }

    var hasAccess: Bool { auth == .authorized || auth == .limited }
    var canUndo: Bool { !history.isEmpty }
    var decidedIDs: Set<String> { kept.union(trashSet) }
    var highQualityICloud: Bool { d.object(forKey: "hqICloud") as? Bool ?? true }

    func requestAccess() async {
        auth = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
        if hasAccess { reload() }
    }

    /// Carga en segundo plano: con 20.000 fotos recorrer la biblioteca bloquearía la interfaz.
    func reload() {
        loadToken += 1
        let token = loadToken, f = filter, newest = newestFirst, g = group
        let decided = decidedIDs, queued = trashSet
        let full = g == nil && f.isDefault
        fronts = []
        skipped = []
        loading = true
        Task.detached(priority: .userInitiated) { [weak self] in
            let r: PHFetchResult<PHAsset>
            if let g {
                let o = PHFetchOptions()
                o.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: true)]
                r = PHAsset.fetchAssets(withLocalIdentifiers: g, options: o)
            } else {
                r = f.fetch(newestFirst: newest)
            }
            var alive = Set<String>(), left = 0, first = r.count
            r.enumerateObjects { a, i, _ in
                let id = a.localIdentifier
                if queued.contains(id) { alive.insert(id) }
                if !decided.contains(id) { left += 1; first = min(first, i) }
            }
            let gone: Set<String> = full ? queued.subtracting(alive) : []
            let l = left, fi = first
            await self?.apply(token, r, left: l, first: fi, gone: gone)
        }
    }

    private func apply(_ token: Int, _ r: PHFetchResult<PHAsset>, left: Int, first: Int, gone: Set<String>) {
        guard token == loadToken else { return }
        if !gone.isEmpty { // borrados fuera de la app: fuera de la cola
            trashSet.subtract(gone)
            trash.removeAll { gone.contains($0) }
            save()
        }
        fetch = r
        remaining = left
        index = first
        loading = false
        advance()
    }

    func decide(_ action: Decision) {
        guard let a = current else { return }
        let id = a.localIdentifier
        let act: Decision = action == .favorite && a.isFavorite ? .keep : action
        push(Step(id: id, action: act))
        mark(act, id, true)
        if act == .favorite { setFavorite(a, true) }
        if fronts.isEmpty || fetch.contains(a) { remaining = max(0, remaining - 1) }
        if !fronts.isEmpty { fronts.removeLast() }
        save()
        advance()
    }

    /// Pasa a la siguiente sin decidir (no entra en el historial ni en la cola).
    func skip() {
        guard let a = current else { return }
        skipped.insert(a.localIdentifier)
        if fronts.isEmpty || fetch.contains(a) { remaining = max(0, remaining - 1) }
        if !fronts.isEmpty { fronts.removeLast() }
        advance()
    }

    func undo() {
        guard let last = history.popLast() else { return }
        mark(last.action, last.id, false)
        if let a = PHAsset.fetchAssets(withLocalIdentifiers: [last.id], options: nil).firstObject {
            if last.action == .favorite { setFavorite(a, false) }
            if fetch.contains(a) { remaining += 1 }
            fronts.append(a)
        }
        save()
        advance()
    }

    /// Desde «Fotos similares»: solo pone en cola; el borrado real sigue siendo `deleteQueued()`.
    func queue(delete del: [String], keep: [String]) {
        for id in del where !trashSet.contains(id) {
            if kept.contains(id) { mark(.keep, id, false) }
            push(Step(id: id, action: .delete))
            mark(.delete, id, true)
        }
        for id in keep where !kept.contains(id) && !trashSet.contains(id) {
            push(Step(id: id, action: .keep))
            mark(.keep, id, true)
        }
        save()
        reload()
    }

    /// «Guardar todas»: conservadas, sin borrar nada, y fuera de los próximos análisis de similares.
    func keepGroup(_ ids: [String]) {
        similarKept.formUnion(ids)
        queue(delete: [], keep: ids)
    }

    func startGroup(_ ids: [String]) { group = ids; tab = 0; reload() }
    func endGroup() { group = nil; reload() }

    func unqueue(_ id: String) {
        mark(.delete, id, false)
        history.removeAll { $0.id == id && $0.action == .delete }
        save()
        reload()
    }

    /// Un único lote: iOS pide una confirmación y lo manda a "Eliminado recientemente" (30 días).
    func deleteQueued() async -> Bool {
        let ids = trash, bytes = queuedBytes
        let assets = PHAsset.fetchAssets(withLocalIdentifiers: ids, options: nil)
        do {
            try await PHPhotoLibrary.shared().performChanges { PHAssetChangeRequest.deleteAssets(assets) }
        } catch { return false } // cancelado o error: la cola se conserva
        let done = Set(ids)
        trashSet.subtract(done)
        trash.removeAll { done.contains($0) }
        history.removeAll { $0.action == .delete && done.contains($0.id) }
        stats.deleted += assets.count
        stats.freedBytes += bytes
        save()
        reload()
        return true
    }

    func resetProgress() {
        kept = []
        keptCount = 0
        similarKept = []
        history.removeAll { $0.action != .delete }
        save()
        reload()
    }

    func upcoming(_ n: Int) -> [PHAsset] {
        var out: [PHAsset] = [], i = index + 1
        while out.count < n && i < fetch.count {
            let a = fetch.object(at: i)
            if !isDecided(a.localIdentifier) { out.append(a) }
            i += 1
        }
        return out
    }

    func imageOptions(network: Bool) -> PHImageRequestOptions {
        let o = PHImageRequestOptions()
        o.deliveryMode = .opportunistic
        o.resizeMode = .fast
        o.isNetworkAccessAllowed = network
        return o
    }

    /// shortcut: "fileSize" is an undocumented PHAssetResource key used by many App Store apps; if App Review objects, estimate from pixels/duration.
    nonisolated static func fileSize(_ a: PHAsset) -> Int64 {
        PHAssetResource.assetResources(for: a).reduce(Int64(0)) { $0 + ((($1.value(forKey: "fileSize") as? NSNumber)?.int64Value) ?? 0) }
    }

    private func push(_ s: Step) {
        history.append(s)
        if history.count > Self.historyLimit { history.removeFirst(history.count - Self.historyLimit) }
    }

    private func mark(_ act: Decision, _ id: String, _ on: Bool) {
        switch act {
        case .delete:
            if on { if trashSet.insert(id).inserted { trash.append(id) } } else { trashSet.remove(id); trash.removeAll { $0 == id } }
        case .keep, .favorite:
            if on { kept.insert(id) } else { kept.remove(id) }
            keptCount = kept.count
        }
        let n = on ? 1 : -1
        stats.reviewed += n
        if act != .delete { stats.kept += n }
        if act == .favorite { stats.favorited += n }
    }

    private func setFavorite(_ a: PHAsset, _ on: Bool) {
        PHPhotoLibrary.shared().performChanges({ PHAssetChangeRequest(for: a).isFavorite = on }, completionHandler: nil)
    }

    private func isDecided(_ id: String) -> Bool { kept.contains(id) || trashSet.contains(id) || skipped.contains(id) }

    private func advance() {
        while index < fetch.count && isDecided(fetch.object(at: index).localIdentifier) { index += 1 }
        current = fronts.last ?? (index < fetch.count ? fetch.object(at: index) : nil)
    }

    private func refreshQueuedBytes() {
        bytesToken += 1
        let token = bytesToken, ids = trash, cache = sizeCache
        Task.detached(priority: .utility) { [weak self] in
            var sizes = cache
            let missing = ids.filter { sizes[$0] == nil }
            if !missing.isEmpty {
                PHAsset.fetchAssets(withLocalIdentifiers: missing, options: nil).enumerateObjects { a, _, _ in
                    sizes[a.localIdentifier] = Store.fileSize(a)
                }
            }
            let total = ids.reduce(Int64(0)) { $0 + (sizes[$1] ?? 0) }
            let all = sizes
            await self?.setBytes(token, total, all)
        }
    }

    private func setBytes(_ token: Int, _ total: Int64, _ sizes: [String: Int64]) {
        sizeCache = sizes
        if token == bytesToken { queuedBytes = total }
    }

    private func save() {
        d.set(Array(kept), forKey: "kept")
        d.set(trash, forKey: "trash")
        d.set(Array(similarKept), forKey: "similarKept")
        d.set(try? JSONEncoder().encode(history), forKey: "history")
        d.set(try? JSONEncoder().encode(stats), forKey: "stats")
        d.set(try? JSONEncoder().encode(filter), forKey: "filterState")
        d.set(newestFirst, forKey: "newestFirst")
        refreshQueuedBytes()
    }

    private static func decode<T: Decodable>(_ t: T.Type, _ data: Data?) -> T? {
        data.flatMap { try? JSONDecoder().decode(t, from: $0) }
    }
}

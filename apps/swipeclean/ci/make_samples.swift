// Genera 30 JPEG de prueba: 10 escenas distintas × 3 variantes casi iguales (desplazadas y algo más oscuras).
// Fecha EXIF: cada escena un día distinto (a media tarde), variantes con 2 s; la app solo compara fotos con ±3 h.
// Más 4 páginas DISTINTAS de un documento impreso (misma maqueta, 20 s entre sí): nunca deben agruparse.
// Más 6 capturas de pantalla de chats DISTINTOS (misma interfaz, 20 s entre sí): nunca deben agruparse.
// Photos marca como captura (mediaSubtypes .photoScreenshot) un PNG con EXIF UserComment "Screenshot", como hace iOS;
// la matriz "kind-matrix" del UI test muestra si el simulador lo respetó (screenshots=6).
import CoreGraphics
import CoreText
import Foundation
import ImageIO

let out = URL(fileURLWithPath: CommandLine.arguments[1])
try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
var seed: UInt64 = 7
func rnd() -> Double { seed = seed &* 6364136223846793005 &+ 1442695040888963407; return Double(seed >> 11) / Double(UInt64(1) << 53) }
func hsb(_ h: Double, _ s: Double, _ b: Double) -> CGColor {
    let x = (h - floor(h)) * 6, i = Int(x) % 6, f = x - floor(x)
    let p = b * (1 - s), q = b * (1 - f * s), t = b * (1 - (1 - f) * s)
    let c = [(b, t, p), (q, b, p), (p, b, t), (p, q, b), (t, p, b), (b, p, q)][i]
    return CGColor(red: c.0, green: c.1, blue: c.2, alpha: 1)
}
let W = 1200, H = 900
let fmt = DateFormatter()
fmt.dateFormat = "yyyy:MM:dd HH:mm:ss"
fmt.locale = Locale(identifier: "en_US_POSIX")
let base = Date(timeIntervalSince1970: 1_750_000_000)
for s in 0..<10 {
    let hue = rnd(), style = s % 3
    let shapes = (0..<16).map { _ in (rnd(), rnd(), 0.04 + rnd() * 0.22, rnd()) }
    for v in 0..<3 {
        let ctx = CGContext(data: nil, width: W, height: H, bitsPerComponent: 8, bytesPerRow: 0,
                            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        let dx = Double(v) * 10, light = 1 - Double(v) * 0.04
        ctx.setFillColor(hsb(hue, 0.35, 0.95 * light)); ctx.fill(CGRect(x: 0, y: 0, width: W, height: H))
        if style == 1 {
            for k in stride(from: 0, to: W + H, by: 60) {
                ctx.setFillColor(hsb(hue + 0.5, 0.6, 0.6 * light))
                ctx.move(to: CGPoint(x: Double(k) + dx, y: 0)); ctx.addLine(to: CGPoint(x: Double(k) + 30 + dx, y: 0))
                ctx.addLine(to: CGPoint(x: Double(k) - Double(H) + 30 + dx, y: Double(H))); ctx.addLine(to: CGPoint(x: Double(k) - Double(H) + dx, y: Double(H)))
                ctx.fillPath()
            }
        } else if style == 2 {
            for gx in 0..<12 { for gy in 0..<9 where (gx + gy) % 2 == 0 {
                ctx.setFillColor(hsb(hue + 0.3, 0.5, 0.5 * light))
                ctx.fill(CGRect(x: Double(gx * 100) + dx, y: Double(gy * 100), width: 100, height: 100))
            } }
        }
        for (x, y, r, h) in shapes {
            ctx.setFillColor(hsb(hue + h * 0.6, 0.8, 0.85 * light))
            let rr = r * Double(H)
            let rect = CGRect(x: x * Double(W) - rr + dx, y: y * Double(H) - rr, width: rr * 2, height: rr * 2)
            if h > 0.5 { ctx.fillEllipse(in: rect) } else { ctx.fill(rect) }
        }
        let url = out.appendingPathComponent(String(format: "s%02d_v%d.jpg", s, v))
        let dest = CGImageDestinationCreateWithURL(url as CFURL, "public.jpeg" as CFString, 1, nil)!
        let date = fmt.string(from: base.addingTimeInterval(Double(s) * 86400 + Double(v) * 2))
        let props: [CFString: Any] = [
            kCGImageDestinationLossyCompressionQuality: 0.9,
            kCGImagePropertyExifDictionary: [kCGImagePropertyExifDateTimeOriginal: date, kCGImagePropertyExifDateTimeDigitized: date],
            kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFDateTime: date],
        ]
        CGImageDestinationAddImage(dest, ctx.makeImage()!, props as CFDictionary)
        precondition(CGImageDestinationFinalize(dest), "write failed \(url.path)")
    }
}
let SW = 1179, SH = 2556
for c in 0..<6 {
    let ctx = CGContext(data: nil, width: SW, height: SH, bitsPerComponent: 8, bytesPerRow: 0,
                        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    ctx.setFillColor(CGColor(red: 0.93, green: 0.9, blue: 0.85, alpha: 1)); ctx.fill(CGRect(x: 0, y: 0, width: SW, height: SH))
    ctx.setFillColor(CGColor(red: 0.97, green: 0.97, blue: 0.97, alpha: 1))
    ctx.fill(CGRect(x: 0, y: SH - 300, width: SW, height: 300)); ctx.fill(CGRect(x: 0, y: 0, width: SW, height: 260)) // cabecera + barra de escribir
    var y = Double(SH - 380)
    while y > 320 { // burbujas de chat: lado, ancho y alto al azar en cada captura
        let mine = rnd() < 0.5, w = 300 + rnd() * 600, h = 90 + rnd() * 260
        ctx.setFillColor(mine ? CGColor(red: 0.85, green: 0.98, blue: 0.8, alpha: 1) : CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        let r = CGRect(x: mine ? Double(SW) - 40 - w : 40, y: y - h, width: w, height: h)
        ctx.addPath(CGPath(roundedRect: r, cornerWidth: 30, cornerHeight: 30, transform: nil)); ctx.fillPath()
        ctx.setFillColor(CGColor(gray: 0.25, alpha: 1))
        var ty = r.maxY - 50
        while ty > r.minY + 20 { ctx.fill(CGRect(x: r.minX + 30, y: ty, width: (w - 60) * (0.5 + rnd() * 0.5), height: 22)); ty -= 44 }
        y -= h + 30 + rnd() * 60
    }
    let url = out.appendingPathComponent(String(format: "shot%02d.png", c))
    let dest = CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil)!
    let date = fmt.string(from: base.addingTimeInterval(20 * 86400 + Double(c) * 20))
    let props: [CFString: Any] = [
        kCGImagePropertyExifDictionary: [kCGImagePropertyExifUserComment: "Screenshot",
                                         kCGImagePropertyExifDateTimeOriginal: date, kCGImagePropertyExifDateTimeDigitized: date],
    ]
    CGImageDestinationAddImage(dest, ctx.makeImage()!, props as CFDictionary)
    precondition(CGImageDestinationFinalize(dest), "write failed \(url.path)")
}
let syl = ["ra", "mo", "ten", "lu", "ca", "bri", "sol", "de", "na", "por", "vi", "es", "tan", "go", "mi", "re", "pla", "zu", "ter", "co"]
func word() -> String { (0..<(2 + Int(rnd() * 3))).map { _ in syl[Int(rnd() * Double(syl.count))] }.joined() }
let font = CTFontCreateWithName("Helvetica" as CFString, 40, nil)
func draw(_ ctx: CGContext, _ text: String, _ x: Double, _ y: Double) {
    let attrs = [NSAttributedString.Key(kCTFontAttributeName as String): font,
                 NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 0.1, alpha: 1)] as [NSAttributedString.Key: Any]
    ctx.textPosition = CGPoint(x: x, y: y)
    CTLineDraw(CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attrs)), ctx)
}
let PW = 1200, PH = 1600
for pg in 0..<4 {
    let ctx = CGContext(data: nil, width: PW, height: PH, bitsPerComponent: 8, bytesPerRow: 0,
                        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    ctx.setFillColor(CGColor(gray: 0.97, alpha: 1)); ctx.fill(CGRect(x: 0, y: 0, width: PW, height: PH))
    draw(ctx, "INFORME ANUAL  pagina \(pg + 1)", 90, Double(PH) - 140)
    var y = Double(PH) - 240
    while y > 120 { // misma maqueta en todas las páginas; el texto cambia
        draw(ctx, (0..<6).map { _ in word() }.joined(separator: " "), 90, y)
        y -= 62
    }
    let url = out.appendingPathComponent(String(format: "doc%02d.jpg", pg))
    let dest = CGImageDestinationCreateWithURL(url as CFURL, "public.jpeg" as CFString, 1, nil)!
    let date = fmt.string(from: base.addingTimeInterval(25 * 86400 + Double(pg) * 20))
    let props: [CFString: Any] = [
        kCGImageDestinationLossyCompressionQuality: 0.9,
        kCGImagePropertyExifDictionary: [kCGImagePropertyExifDateTimeOriginal: date, kCGImagePropertyExifDateTimeDigitized: date],
    ]
    CGImageDestinationAddImage(dest, ctx.makeImage()!, props as CFDictionary)
    precondition(CGImageDestinationFinalize(dest), "write failed \(url.path)")
}
print("30 samples + 4 document pages + 6 screenshots in \(out.path)")

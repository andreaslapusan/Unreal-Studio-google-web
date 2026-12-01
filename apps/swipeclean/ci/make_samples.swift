// Genera 30 JPEG de prueba: 10 escenas distintas × 3 variantes casi iguales (desplazadas y algo más oscuras).
// Fecha EXIF: cada escena un día distinto (a media tarde), variantes con 2 s; la app solo compara fotos con ±3 h.
import CoreGraphics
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
print("30 samples in \(out.path)")

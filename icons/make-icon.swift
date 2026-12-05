// AI Watch Home Screen icon: Claude ring (outside), Gemini ring (inside), AI sparkle in the centre.
// Build: swiftc -O icons/make-icon.swift -o /tmp/aiw-icon; run: /tmp/aiw-icon ECEAE6 <size> <out.png> [maskable] (light stone, chosen 2026-12-05)
import AppKit
let args = CommandLine.arguments
let bg = UInt32(args[1], radix: 16)!, size = Int(args[2])!, out = args[3], maskable = args.count > 4
func col(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: a)
}
let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                    space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
let k: CGFloat = maskable ? 0.8 : 1   // maskable icons keep the mark inside the safe circle
let s = CGFloat(size) / 1024 * k, c = CGPoint(x: CGFloat(size) / 2, y: CGFloat(size) / 2)
let luminance = 0.2126 * CGFloat((bg >> 16) & 0xFF) + 0.7152 * CGFloat((bg >> 8) & 0xFF) + 0.0722 * CGFloat(bg & 0xFF)
let light = luminance > 140
let ink: UInt32 = light ? 0x1B1D22 : 0xF3F5F8
ctx.setFillColor(col(bg)); ctx.fill(CGRect(x: 0, y: 0, width: size, height: size))
ctx.setLineCap(.round)
func arc(_ r: CGFloat, _ w: CGFloat, _ frac: CGFloat, _ hex: UInt32, _ a: CGFloat = 1) {
    ctx.setLineWidth(w * s); ctx.setStrokeColor(col(hex, a))
    let start = CGFloat.pi / 2
    ctx.addArc(center: c, radius: r * s, startAngle: start, endAngle: start - 2 * .pi * frac, clockwise: true); ctx.strokePath()
}
let w: CGFloat = 104
arc(334, w, 1, ink, light ? 0.08 : 0.10); arc(334, w, 0.72, 0xD97757)
arc(206, w, 1, ink, light ? 0.08 : 0.10); arc(206, w, 0.45, 0x6F7BF7)
// Four-point sparkle with curved sides.
func sparkle(_ center: CGPoint, _ r: CGFloat) {
    let p = CGMutablePath(), pinch: CGFloat = 0.16
    let pts = (0..<4).map { i -> CGPoint in
        let a = CGFloat(i) * .pi / 2 + .pi / 2
        return CGPoint(x: center.x + cos(a) * r, y: center.y + sin(a) * r)
    }
    p.move(to: pts[0])
    for i in 0..<4 {
        let next = pts[(i + 1) % 4]
        let ctrl = CGPoint(x: center.x + (pts[i].x + next.x - 2 * center.x) * pinch, y: center.y + (pts[i].y + next.y - 2 * center.y) * pinch)
        p.addQuadCurve(to: next, control: ctrl)
    }
    p.closeSubpath(); ctx.addPath(p); ctx.setFillColor(col(ink)); ctx.fillPath()
}
sparkle(c, 112 * s)
let png = NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])!
try! png.write(to: URL(fileURLWithPath: out))

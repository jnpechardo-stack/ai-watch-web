// AI Watch Home Screen icon. Build: swiftc -O icons/make-icon.swift -o /tmp/aiw-icon; then: /tmp/aiw-icon A <size> <out.png> [maskable]. Options B and C were rejected 2026-12-05.
import AppKit
let args = CommandLine.arguments
let variant = args[1], size = Int(args[2])!, out = args[3], maskable = args.count > 4
func col(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: a)
}
let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                    space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
let s = CGFloat(size) / 1024, c = CGPoint(x: CGFloat(size) / 2, y: CGFloat(size) / 2)
let k: CGFloat = maskable ? 0.8 : 1  // maskable icons keep the mark inside the safe circle
let claude: UInt32 = 0xD97757, gemini: UInt32 = 0x6F7BF7
let dark = variant != "B"
ctx.setFillColor(col(dark ? 0x111214 : 0xF4F3F0)); ctx.fill(CGRect(x: 0, y: 0, width: size, height: size))
ctx.setLineCap(.round)
func arc(_ r: CGFloat, _ w: CGFloat, _ from: CGFloat, _ frac: CGFloat, _ hex: UInt32, _ a: CGFloat = 1) {
    ctx.setLineWidth(w * s * k); ctx.setStrokeColor(col(hex, a))
    let start = CGFloat.pi / 2 - 2 * .pi * from
    ctx.addArc(center: c, radius: r * s * k, startAngle: start, endAngle: start - 2 * .pi * frac, clockwise: true); ctx.strokePath()
}
let track: UInt32 = dark ? 0xFFFFFF : 0x111214
switch variant {
case "A", "B":  // two rings: Claude outside, Gemini inside, faint tracks
    arc(330, 64, 0, 1, track, dark ? 0.07 : 0.07); arc(330, 64, 0, 0.72, claude)
    arc(225, 64, 0, 1, track, dark ? 0.07 : 0.07); arc(225, 64, 0, 0.45, gemini)
case "C":  // one ring, two segments
    arc(300, 84, 0, 1, track, 0.07)
    arc(300, 84, 0.03, 0.52, claude); arc(300, 84, 0.62, 0.28, gemini)
default: break
}
if variant == "A" {  // "AI" in the centre so it is not mistaken for a fitness-rings icon
    let font = NSFont.systemFont(ofSize: 190 * s * k, weight: .heavy)
    let text = NSAttributedString(string: "AI", attributes: [.font: font, .foregroundColor: NSColor(srgbRed: 0.953, green: 0.961, blue: 0.973, alpha: 1), .kern: -4 * s * k])
    let line = CTLineCreateWithAttributedString(text)
    let b = CTLineGetImageBounds(line, ctx)
    ctx.textPosition = CGPoint(x: c.x - b.midX, y: c.y - b.midY)
    CTLineDraw(line, ctx)
}
let png = NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])!
try! png.write(to: URL(fileURLWithPath: out))

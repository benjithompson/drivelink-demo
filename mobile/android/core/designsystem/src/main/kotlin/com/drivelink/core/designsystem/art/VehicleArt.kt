package com.drivelink.core.designsystem.art

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.tooling.preview.Preview
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/** Body style of the DriveLink vehicle illustrations. */
enum class BodyStyle { Crossover, Sedan }

/** Paint options for the demo vehicles. Names are invented. */
object VehiclePaint {
    val ArcticWhite = Color(0xFFF1F3F5)
    val GlacierBlue = Color(0xFF7FA7C9)
    val GraphiteGray = Color(0xFF4A5059)
    val MidnightBlack = Color(0xFF1C1F24)
    val EmberRed = Color(0xFFB3322A)
    val SageGreen = Color(0xFF8DA399)
}

private const val VIEW_W = 360f
private const val VIEW_H = 150f
private const val GROUND_Y = 140f

/** The shape of the wheel arch openings. */
private sealed interface ArchShape {
    /** A round arch of radius [r] around the wheel centre. */
    data class Round(val r: Float) : ArchShape

    /** A faceted arch: corner offsets from the wheel centre, rear end first. The first and last points sit on the sill. */
    data class Faceted(val corners: List<Offset>) : ArchShape
}

private enum class WheelStyle { Turbine, TwinSpoke }

/**
 * One body style, drawn facing left in a 360 x 150 viewport at about 70 units per metre. The ground is at y = 140.
 * The outlines follow a side photograph of a reference car of the class, corrected for perspective,
 * so the proportions are real: wheelbase, overhangs, wheel size, ride height, roof and beltline.
 * The art has no badges or logos.
 */
private data class SideProfile(
    /** The body outline from the front bumper corner over the roof to the rear bumper corner. The sill and arches close it. */
    val upperBody: String,
    val glass: String,
    /** Gloss-black pillars, clipped to [glass]. */
    val pillars: List<String>,
    val rearGlass: String?,
    val seams: String,
    val shoulder: String,
    val crease: String,
    val mirror: String,
    val headLight: String,
    val tailLight: String,
    val handles: List<Offset>,
    val fuelDoor: Offset,
    val frontWheelX: Float,
    val rearWheelX: Float,
    val wheelR: Float,
    val arch: ArchShape,
    val sillY: Float,
    val roofY: Float,
    /** Top of the lower body trim band. */
    val rockerY: Float,
    /** True: grey arch and rocker cladding, as on a crossover. False: a thin black sill blade. */
    val cladding: Boolean,
    /** A recessed panel low on the doors, as on the reference crossover. */
    val doorGarnish: String?,
    /** True: a bright trim line round the side glass. */
    val chromeGlassTrim: Boolean,
    val wheel: WheelStyle,
) {
    val wheelY: Float get() = GROUND_Y - wheelR
}

// Reference: a mid-size electric crossover hatch (about 4.6 m long, 1.6 m high, 3.0 m wheelbase, 20-inch wheels),
// from a side photograph corrected for perspective. Faceted arches with grey cladding, a roof spoiler,
// a near-vertical tailgate and a long flat roof.
private val CrossoverProfile = SideProfile(
    upperBody = "M26,124 L21,121 C18,118 17,110 17,100 L18,90 C18,86 20,83 24,80 C45,73 75,65 100,57 L106,55 " +
        "C124,42 142,30 165,22 C172,20 180,19 190,19 L262,19 C272,19 290,21 312,24 L311,28 C306,29 300,30 294,31 " +
        "C310,40 324,48 334,54 C340,57 343,61 343,66 L343,92 C343,100 340,108 334,116 C332,119 330,122 326,124",
    glass = "M112,59 C122,48 140,34 160,27 C166,26 172,25 178,25 L236,25 C244,32 258,44 271,53 C230,55 160,58 112,59 Z",
    pillars = listOf("M183,24 L191,24 L186,59 L178,59 Z", "M232,24 L238,24 L262,54 L254,54 Z"),
    rearGlass = "M286,31 L296,30 C310,38 322,46 331,52 L325,55 C312,48 298,41 286,31 Z",
    seams = "M98,58 C96,70 95,90 96,118 M182,58 C181,80 181,100 182,124 M270,55 C266,62 263,68 261,77 " +
        "M34,79 C55,73 80,65 99,59",
    shoulder = "M112,72 C150,70 175,69 182,68 M182,63 C230,61 290,59 332,62",
    crease = "M100,74 L180,95",
    mirror = "M108,57 C104,52 106,47 112,46 C118,46 122,49 122,53 L120,59 Z",
    headLight = "M18,84 L33,79 L34,83 L19,88 Z",
    tailLight = "M318,61 L341,63 L341,69 L318,67 Z",
    handles = listOf(Offset(160f, 71f), Offset(243f, 65f)),
    fuelDoor = Offset(286f, 63f),
    frontWheelX = 58f,
    rearWheelX = 277f,
    wheelR = 26.5f,
    arch = ArchShape.Faceted(
        listOf(
            Offset(31f, 10.5f), Offset(31f, 0f), Offset(27f, -14f), Offset(17f, -26f), Offset(4f, -31f),
            Offset(-4f, -31f), Offset(-17f, -26f), Offset(-27f, -14f), Offset(-31f, 0f), Offset(-31f, 10.5f),
        ),
    ),
    sillY = 124f,
    roofY = 19f,
    rockerY = 117f,
    cladding = true,
    doorGarnish = "M118,107 L246,104 L246,114 L118,114 Z",
    chromeGlassTrim = false,
    wheel = WheelStyle.Turbine,
)

// Reference: a mid-size fastback sedan (about 4.9 m long, 1.45 m high, 2.84 m wheelbase, 19-inch wheels),
// from a side photograph. A long low hood, the roof peak over the B-pillar, a fastback into a short deck
// with a lip spoiler, and a bright trim line round the side glass.
private val SedanProfile = SideProfile(
    upperBody = "M22,126 C18,126 16,124 15,120 L15,102 C15,96 17,92 20,89 C30,84 65,75 102,68 " +
        "C122,56 150,46 180,42 C186,41 196,40 206,40.5 C240,42 268,50 300,62 C315,67 330,68 341,67 L342,70 " +
        "C342,74 340,77 340,80 C343,86 345,95 345,105 L344,116 C343,121 340,124 334,125",
    glass = "M120,71 C135,60 155,50 178,46 C200,43 225,44 240,47 C255,51 268,58 278,66 Z",
    pillars = listOf("M186,44 L193,44 L190,71 L183,71 Z", "M244,46 L249,47 L259,68 L254,68 Z"),
    rearGlass = null,
    seams = "M108,70 C106,85 106,105 107,125 M187,71 C186,90 186,110 187,125 M259,68 C260,76 261,82 262,89",
    shoulder = "M40,86 C120,80 220,77 330,76",
    crease = "M100,104 C160,100 210,99 246,101",
    mirror = "M122,70 C120,65 124,62 132,62 C138,62 141,65 140,69 L136,72 Z",
    headLight = "M17,92 C22,89 32,87 46,85 L45,88 C33,90 24,92 18,95 Z",
    tailLight = "M318,72 L342,73 L341,79 L320,77 Z",
    handles = listOf(Offset(156f, 82f), Offset(233f, 80f)),
    fuelDoor = Offset(270f, 70f),
    frontWheelX = 73f,
    rearWheelX = 272f,
    wheelR = 23.8f,
    arch = ArchShape.Round(27.5f),
    sillY = 125f,
    roofY = 40f,
    rockerY = 121f,
    cladding = false,
    doorGarnish = null,
    chromeGlassTrim = true,
    wheel = WheelStyle.TwinSpoke,
)

private fun String.toPath(): Path = PathParser().parsePathString(this).toPath()

private fun fmt(v: Float) = "%.2f".format(java.util.Locale.ROOT, v)

/** The arch opening as path commands from the rear end to the front end, starting with a line to the rear end. */
private fun SideProfile.archCommands(cx: Float, grow: Float = 0f): String = when (val a = arch) {
    is ArchShape.Round -> {
        val r = a.r + grow
        val dy = sillY - wheelY
        val dx = sqrt(r * r - dy * dy)
        "L${fmt(cx + dx)},${fmt(sillY)} A${fmt(r)},${fmt(r)} 0 1 0 ${fmt(cx - dx)},${fmt(sillY)} "
    }
    is ArchShape.Faceted -> {
        val r = a.corners[1].x
        val k = (r + grow) / r
        a.corners.mapIndexed { i, o ->
            val y = if (i == 0 || i == a.corners.lastIndex) sillY + if (grow > 0f) 4f else 0f else wheelY + o.y * k
            "L${fmt(cx + o.x * k)},${fmt(y)}"
        }.joinToString(" ", postfix = " ")
    }
}

/** The closed body: [SideProfile.upperBody], then the sill with the two wheel arches cut out. */
private fun SideProfile.bodyPath(): String = "$upperBody ${archCommands(rearWheelX)}${archCommands(frontWheelX)}Z"

/** The dark wheel well that shows in the gap between the tyre and the arch. */
private fun SideProfile.wellPath(cx: Float): String = "M" + archCommands(cx).drop(1) + "Z"

/** The grey cladding band round a faceted arch, as an open line to stroke. */
private fun SideProfile.claddingPath(cx: Float): String = "M" + archCommands(cx, grow = 2.6f).drop(1)

private class ProfilePaths(p: SideProfile) {
    val body = p.bodyPath().toPath()
    val glass = p.glass.toPath()
    val pillars = p.pillars.map { it.toPath() }
    val rearGlass = p.rearGlass?.toPath()
    val seams = p.seams.toPath()
    val shoulder = p.shoulder.toPath()
    val crease = p.crease.toPath()
    val mirror = p.mirror.toPath()
    val headLight = p.headLight.toPath()
    val tailLight = p.tailLight.toPath()
    val wells = listOf(p.frontWheelX, p.rearWheelX).map { p.wellPath(it).toPath() }
    val cladding = if (p.cladding) listOf(p.frontWheelX, p.rearWheelX).map { p.claddingPath(it).toPath() } else emptyList()
    val doorGarnish = p.doorGarnish?.toPath()
    val glassGlare = "M150,0 L178,0 L140,90 L112,90 Z".toPath()
}

/**
 * Flat side-profile vehicle illustration. Width-driven; height follows a 360:150 ratio.
 */
@Composable
fun VehicleSideView(
    modifier: Modifier = Modifier,
    style: BodyStyle = BodyStyle.Crossover,
    paint: Color = VehiclePaint.ArcticWhite,
    lightsOn: Boolean = false,
) {
    val profile = if (style == BodyStyle.Crossover) CrossoverProfile else SedanProfile
    val paths = remember(profile) { ProfilePaths(profile) }
    Canvas(modifier.aspectRatio(VIEW_W / VIEW_H)) {
        val s = size.width / VIEW_W
        scale(s, s, pivot = Offset.Zero) {
            drawVehicle(profile, paths, paint, lightsOn)
        }
    }
}

private val Cladding = Color(0xFF2E333A)
private val RockerGrey = Color(0xFF6B737C)
private val SillBlade = Color(0xFF23272D)
private val WheelWell = Color(0xFF15181C)
private val GlossBlack = Color(0xFF0E1216)
private val BrightTrim = Color(0xFFD5DCE3)

private fun DrawScope.drawVehicle(p: SideProfile, paths: ProfilePaths, paint: Color, lightsOn: Boolean) {
    // Ground shadow.
    drawOval(
        brush = Brush.radialGradient(
            listOf(Color.Black.copy(alpha = 0.32f), Color.Transparent),
            center = Offset(VIEW_W / 2, GROUND_Y - 1),
            radius = 176f,
        ),
        topLeft = Offset(4f, GROUND_Y - 8),
        size = Size(VIEW_W - 8f, 14f),
    )
    paths.wells.forEach { drawPath(it, WheelWell) }

    // Body with a top-down sheen, then the details that sit inside the body outline.
    drawPath(
        paths.body,
        brush = Brush.verticalGradient(
            listOf(lerp(paint, Color.White, 0.45f), paint, lerp(paint, Color.Black, 0.2f)),
            startY = p.roofY,
            endY = p.sillY,
        ),
    )
    clipPath(paths.body) {
        val rockerHeight = p.sillY - p.rockerY + 5f
        if (p.cladding) {
            drawRect(RockerGrey, topLeft = Offset(0f, p.rockerY), size = Size(VIEW_W, rockerHeight))
            drawRect(Color(0xFF1A1E23), topLeft = Offset(0f, p.rockerY - 1.6f), size = Size(VIEW_W, 1.6f))
            paths.cladding.forEach {
                drawPath(it, Cladding, style = Stroke(width = 5.2f, join = StrokeJoin.Round))
            }
        } else {
            drawRect(SillBlade, topLeft = Offset(0f, p.rockerY), size = Size(VIEW_W, rockerHeight))
            for (cx in listOf(p.frontWheelX, p.rearWheelX)) {
                val r = (p.arch as ArchShape.Round).r + 0.8f
                drawCircle(Color.Black.copy(alpha = 0.25f), r, Offset(cx, p.wheelY), style = Stroke(width = 1.4f))
            }
        }
        paths.doorGarnish?.let { garnish ->
            drawPath(garnish, lerp(paint, Color.Black, 0.12f))
            clipPath(garnish) {
                for (y in listOf(108.5f, 110.5f, 112.5f)) {
                    drawLine(Color.Black.copy(alpha = 0.18f), Offset(118f, y), Offset(246f, y - 1.2f), strokeWidth = 0.4f)
                }
            }
        }
        drawPath(paths.crease, Color.White.copy(alpha = 0.35f), style = Stroke(width = 1.1f))
        translate(0f, 1.4f) { drawPath(paths.crease, Color.Black.copy(alpha = 0.08f), style = Stroke(width = 1.2f)) }
        drawPath(paths.shoulder, Color.White.copy(alpha = 0.5f), style = Stroke(width = 1.3f))
        translate(0f, 1.6f) { drawPath(paths.shoulder, Color.Black.copy(alpha = 0.12f), style = Stroke(width = 1.3f)) }
        drawPath(paths.seams, Color.Black.copy(alpha = 0.30f), style = Stroke(width = 0.8f))
    }

    // Side glass with a soft glare and gloss-black pillars.
    val glassBrush = Brush.verticalGradient(
        listOf(Color(0xFF4A5C72), Color(0xFF18212C)),
        startY = p.roofY,
        endY = p.roofY + 40f,
    )
    drawPath(paths.glass, glassBrush)
    clipPath(paths.glass) {
        drawPath(paths.glassGlare, Color.White.copy(alpha = 0.10f))
        paths.pillars.forEach { drawPath(it, GlossBlack) }
    }
    paths.rearGlass?.let {
        drawPath(it, glassBrush)
        drawPath(it, GlossBlack, style = Stroke(width = 0.6f))
    }
    if (p.chromeGlassTrim) {
        drawPath(paths.glass, BrightTrim, style = Stroke(width = 1.1f))
    } else {
        drawPath(paths.glass, GlossBlack, style = Stroke(width = 0.9f))
    }
    drawPath(paths.body, Color.Black.copy(alpha = 0.28f), style = Stroke(width = 0.9f))

    // Flush door handles, fuel or charge door, mirror and lamps.
    for (h in p.handles) {
        drawRoundRect(lerp(paint, Color.Black, 0.3f), h, Size(15f, 2.4f), CornerRadius(1.2f, 1.2f))
    }
    drawRoundRect(
        Color.Black.copy(alpha = 0.25f), p.fuelDoor, Size(11f, 8f), CornerRadius(2f, 2f),
        style = Stroke(width = 0.8f),
    )
    drawPath(paths.mirror, lerp(paint, Color.Black, 0.08f))
    drawPath(paths.mirror, Color.Black.copy(alpha = 0.35f), style = Stroke(width = 0.6f))
    drawPath(paths.headLight, if (lightsOn) Color(0xFFFFF4C2) else Color(0xFFEEF3F7))
    drawPath(paths.headLight, Color.Black.copy(alpha = 0.35f), style = Stroke(width = 0.5f))
    drawPath(paths.tailLight, Color(0xFFC0392B))
    drawPath(paths.tailLight, Color.Black.copy(alpha = 0.3f), style = Stroke(width = 0.4f))

    for (cx in listOf(p.frontWheelX, p.rearWheelX)) drawWheel(cx, p.wheelY, p.wheelR, p.wheel)
}

private val Tyre = Color(0xFF1E2228)
private val Sidewall = Color(0xFF2C323A)
private val RimShadow = Color(0xFF2F353D)
private val Alloy = Color(0xFFB9C2CC)
private val AlloyBright = Color(0xFFC9D0D8)
private val HubDark = Color(0xFF3A414A)

private fun DrawScope.drawWheel(cx: Float, cy: Float, r: Float, style: WheelStyle) {
    val c = Offset(cx, cy)
    drawCircle(Tyre, radius = r, center = c)
    drawCircle(Sidewall, radius = r * 0.92f, center = c, style = Stroke(width = 1.2f))
    when (style) {
        WheelStyle.Turbine -> {
            // Twelve curved blades, like an aero wheel.
            val rim = r * 0.74f
            drawCircle(RimShadow, radius = rim, center = c)
            val blade = Path()
            for (i in 0 until 12) {
                val a = Math.toRadians(i * 30.0)
                blade.reset()
                listOf(0.28, 0.55, 0.8, 0.97).forEachIndexed { j, t ->
                    val b = a + (t - 0.28) * 0.9
                    val x = cx + (cos(b) * rim * t).toFloat()
                    val y = cy + (sin(b) * rim * t).toFloat()
                    if (j == 0) blade.moveTo(x, y) else blade.lineTo(x, y)
                }
                drawPath(
                    blade, AlloyBright,
                    style = Stroke(width = r * 0.07f, cap = StrokeCap.Round, join = StrokeJoin.Round),
                )
            }
            drawCircle(AlloyBright, radius = rim * 0.97f, center = c, style = Stroke(width = r * 0.05f))
            drawCircle(HubDark, radius = r * 0.24f, center = c)
            drawCircle(Color(0xFF9AA3AD), radius = r * 0.12f, center = c)
        }
        WheelStyle.TwinSpoke -> {
            // Five twin spokes.
            val rim = r * 0.72f
            drawCircle(RimShadow, radius = rim, center = c)
            for (i in 0 until 5) {
                for (twin in listOf(-8.0, 8.0)) {
                    val a = Math.toRadians(i * 72.0 - 90.0 + twin)
                    val end = Offset(cx + (cos(a) * rim * 0.93).toFloat(), cy + (sin(a) * rim * 0.93).toFloat())
                    drawLine(Alloy, c, end, strokeWidth = r * 0.11f, cap = StrokeCap.Round)
                }
            }
            drawCircle(AlloyBright, radius = rim * 0.95f, center = c, style = Stroke(width = r * 0.07f))
            drawCircle(AlloyBright, radius = r * 0.2f, center = c)
            drawCircle(HubDark, radius = r * 0.09f, center = c)
        }
    }
}

/** Openings shown on the top-down status view. */
data class VehicleOpenings(
    val frontLeft: Boolean = false,
    val frontRight: Boolean = false,
    val rearLeft: Boolean = false,
    val rearRight: Boolean = false,
    val trunk: Boolean = false,
    val hood: Boolean = false,
)

private const val TOP_W = 160f
private const val TOP_H = 300f
private const val TOP_MID_X = TOP_W / 2

/**
 * Top-down shapes, front at the top, in a 160 x 300 viewport: a crossover of about 1.9 m by 4.7 m.
 * The left half is drawn and mirrored where the car is symmetric.
 */
private object TopShapes {
    val body = ("M80,8 C108,8 128,12 134,22 C138,34 139,50 139,70 L140,230 C140,262 138,276 132,284 " +
        "C124,291 104,292 80,292 C56,292 36,291 28,284 C22,276 20,262 20,230 L21,70 C21,50 22,34 26,22 " +
        "C32,12 52,8 80,8 Z").toPath()
    val greenhouse = ("M80,86 C104,86 122,88 128,94 L131,214 C131,236 128,248 120,254 C108,258 52,258 40,254 " +
        "C32,248 29,236 29,214 L32,94 C38,88 56,86 80,86 Z").toPath()
    val windshield = "M34,94 C52,86 108,86 126,94 L120,126 C102,122 58,122 40,126 Z".toPath()
    val roof = "M42,130 C60,126 100,126 118,130 L120,214 C100,218 60,218 40,214 Z".toPath()
    val rearGlass = "M39,220 C58,224 102,224 121,220 L118,246 C100,250 60,250 42,246 Z".toPath()
    val hoodSeam = "M27,84 C50,79 110,79 133,84".toPath()
    val trunkSeam = "M33,258 C54,262 106,262 127,258".toPath()
    val hoodArea = "M0,0 L160,0 L160,82 C110,78 50,78 0,82 Z".toPath()
    val trunkArea = "M0,300 L160,300 L160,259 C110,263 50,263 0,259 Z".toPath()
    val hoodCrease = "M50,18 C52,40 54,60 56,82".toPath()
    val mirror = "M22,95 L10,93 C6,93 5,101 9,103 L22,104 Z".toPath()
    val headLight = "M28,22 C34,16 46,13 56,12 L54,18 C44,19 36,22 30,28 Z".toPath()
    val tailLight = "M27,279 C33,285 46,288 56,289 L55,284 C44,283 36,281 30,275 Z".toPath()
}

/** Door edges on the left side of the body (x, top, bottom). The right side mirrors them. */
private const val DOOR_EDGE_X = 20.6f
private val FrontDoor = 100f to 162f
private val RearDoor = 166f to 226f
private const val DOOR_SWING_DEG = 22.0

/** Draws [block] once, then once more mirrored about the centre line of the car. */
private inline fun DrawScope.symmetric(block: DrawScope.() -> Unit) {
    block()
    scale(-1f, 1f, pivot = Offset(TOP_MID_X, TOP_H / 2)) { block() }
}

/**
 * Top-down vehicle diagram for the Vehicle Status screen. Viewport 160 x 300, front at the top.
 * An open door swings out; an open hood or trunk is tinted. Open items are drawn in [alertColor].
 */
@Composable
fun VehicleTopView(
    modifier: Modifier = Modifier,
    fill: Color,
    outline: Color,
    alertColor: Color,
    openings: VehicleOpenings = VehicleOpenings(),
) {
    Canvas(modifier.aspectRatio(TOP_W / TOP_H)) {
        val s = size.width / TOP_W
        scale(s, s, pivot = Offset.Zero) {
            val t = TopShapes
            // Tyres, under the body: only their outer edge shows.
            symmetric {
                for (y in listOf(48f, 224f)) {
                    drawRoundRect(outline, Offset(16f, y), Size(9f, 40f), CornerRadius(3f, 3f))
                }
                drawPath(t.mirror, outline)
            }
            drawPath(t.body, fill)
            clipPath(t.body) {
                if (openings.hood) drawPath(t.hoodArea, alertColor.copy(alpha = 0.22f))
                if (openings.trunk) drawPath(t.trunkArea, alertColor.copy(alpha = 0.22f))
            }
            drawPath(t.body, outline, style = Stroke(width = 2.5f))

            // Cabin: side glass, windshield, roof and rear glass.
            drawPath(t.greenhouse, outline.copy(alpha = 0.30f))
            drawPath(t.windshield, outline.copy(alpha = 0.55f))
            drawPath(t.rearGlass, outline.copy(alpha = 0.55f))
            drawPath(t.roof, fill)
            drawPath(t.roof, outline.copy(alpha = 0.5f), style = Stroke(width = 1.2f))

            symmetric {
                drawPath(t.hoodCrease, outline.copy(alpha = 0.45f), style = Stroke(width = 1.5f))
                drawPath(t.headLight, outline)
                drawPath(t.tailLight, outline)
            }
            fun seam(path: Path, open: Boolean) = drawPath(
                path,
                if (open) alertColor else outline.copy(alpha = 0.6f),
                style = Stroke(width = if (open) 5f else 2f, cap = StrokeCap.Round),
            )
            seam(t.hoodSeam, openings.hood)
            seam(t.trunkSeam, openings.trunk)

            door(openings.frontLeft, FrontDoor, mirrored = false, outline, alertColor)
            door(openings.rearLeft, RearDoor, mirrored = false, outline, alertColor)
            door(openings.frontRight, FrontDoor, mirrored = true, outline, alertColor)
            door(openings.rearRight, RearDoor, mirrored = true, outline, alertColor)
        }
    }
}

/** A door edge on the side of the body. An open door swings out from its front hinge. */
private fun DrawScope.door(open: Boolean, span: Pair<Float, Float>, mirrored: Boolean, outline: Color, alert: Color) {
    val (top, bottom) = span
    val draw: DrawScope.() -> Unit = {
        val hinge = Offset(DOOR_EDGE_X, top)
        if (open) {
            val a = Math.toRadians(DOOR_SWING_DEG)
            val length = bottom - top
            val end = Offset(DOOR_EDGE_X - (length * sin(a)).toFloat(), top + (length * cos(a)).toFloat())
            drawLine(alert.copy(alpha = 0.5f), hinge, Offset(DOOR_EDGE_X, bottom), strokeWidth = 2f)
            drawLine(alert, hinge, end, strokeWidth = 5f, cap = StrokeCap.Round)
        } else {
            drawLine(outline, hinge, Offset(DOOR_EDGE_X, bottom), strokeWidth = 2f, cap = StrokeCap.Round)
        }
    }
    if (mirrored) scale(-1f, 1f, pivot = Offset(TOP_MID_X, TOP_H / 2)) { draw() } else draw()
}

@Preview(widthDp = 360)
@Composable
private fun VehicleSideViewPreview() {
    VehicleSideView(paint = VehiclePaint.GlacierBlue)
}

@Preview(widthDp = 200)
@Composable
private fun VehicleTopViewPreview() {
    VehicleTopView(
        fill = Color(0xFFDCEBF3),
        outline = Color(0xFFC5DEEC),
        alertColor = Color(0xFFE53B23),
        openings = VehicleOpenings(frontLeft = true, trunk = true),
    )
}

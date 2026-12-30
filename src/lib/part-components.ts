/**
 * What is inside each part: the pieces a technician can look at, test or change on their own.
 * Keyed by equipment type, then part. Data only, like part-catalogue.ts.
 *
 * A component gets its own life only where it is known to wear faster or slower than the part it sits in.
 * Without one it simply shares the part's life and status, so the screen never invents a figure for it.
 */
import type { LifeSource } from "./part-catalogue";

export type ComponentDef = { key: string; name: string; look: string; risk: string; years?: number; source?: LifeSource; routine?: boolean; words: string };
type Own = { years?: number; source?: LifeSource; routine?: boolean; words?: string };

const c = (key: string, name: string, look: string, risk: string, own: Own = {}): ComponentDef => ({ key, name, look, risk, words: name.toLowerCase().replace(/ and .*/, "").replace(/s$/, ""), ...own });
const own = (years: number, source: LifeSource, words?: string): Own => ({ years, source, ...(words ? { words } : {}) });
/** Changed at PPM, so its age is unknown until someone records a change. */
const ppm = (years: number, source: LifeSource, words?: string): Own => ({ ...own(years, source, words), routine: true });

const windings = c("windings", "Motor windings", "Low insulation resistance, burnt smell, uneven current between phases.", "The motor burns out.", { words: "winding|rewind" });
const motorBearings = c("mbearings", "Motor bearings", "Noise, heat, vibration at the shaft ends.", "The rotor rubs and the motor seizes.", own(7, "estimate", "motor bearing"));
const terminalBox = c("terminals", "Terminal box", "Loose lugs, heat marks, missing gland or cover.", "A loose phase burns the motor out.", { words: "terminal box|lug" });
const contactors = c("contactors", "Contactors", "Pitted contacts, buzzing coil, hot spots on a thermal scan.", "The equipment does not start, or runs on two phases.", own(10, "estimate", "contactor"));
const overload = c("overload", "Overload relays", "Wrong setting, trips too early or not at all on test.", "The motor has no protection.", { words: "overload" });
const isolator = c("isolator", "Isolator", "Stiff or loose handle, burnt contacts.", "The equipment cannot be made safe to work on.", { words: "isolator" });
const board = c("board", "Controller board", "Fault codes, corrosion, burnt tracks, no spares from the maker.", "The equipment stops or runs without protection.", { words: "controller board|pcb|control board|main board" });
const display = c("display", "Display and keypad", "Dead pixels, stuck keys.", "Alarms cannot be read or reset on site.", { words: "display|keypad|hmi" });
const pressure = c("pressure", "Pressure sensors", "Reading differs from a gauge.", "False trips, or no trip when there should be one.", own(5, "facility", "pressure (sensor|transducer|transmitter|switch)"));
const temperature = c("temperature", "Temperature sensors", "Reading differs from a test thermometer.", "Wrong control and wasted energy.", own(5, "facility", "temperature sensor|temp sensor|thermistor"));
const coilFins = c("fins", "Fins", "Corrosion, dirt between the fins, flattened areas.", "Less heat moves, and the equipment runs longer for the same cooling.", { words: "fin comb|coil clean|coil coating" });
const coilJoints = c("joints", "Headers and joints", "Green or white marks, oil stains, dampness.", "A leak.", { words: "header|brazed joint" });
const actuator = (risk: string, years = 10) => c("actuator", "Actuator", "Not moving on command, position differs from the signal.", risk, own(years, "facility", "actuator"));
const mounts = c("mounts", "Vibration mounts", "Split rubber, collapsed springs.", "Vibration reaches the pipes and the building.", own(10, "estimate", "vibration mount|isolator mount|anti.?vibration"));
const relief = c("relief", "Relief valve", "Date tag older than five years, corrosion, frost at the outlet.", "Pressure is not released safely, or refrigerant leaks away.", own(5, "achr", "relief valve"));

const compressor = [
  windings,
  c("rotors", "Screw rotors", "Falling capacity, rising noise, metal in the oil.", "The compressor needs a rebuild or replacement.", { words: "rotor" }),
  c("bearings", "Compressor bearings", "Vibration trend rising, metal in the oil analysis.", "The rotors touch and the compressor is lost.", own(10, "estimate", "compressor bearing")),
  c("oil", "Oil charge", "Dark oil, acid or moisture on analysis, low level.", "Bearings run dry.", ppm(5, "carrier", "compressor oil|oil change|chiller oil")),
  c("oilfilter", "Oil filter", "High pressure drop across the filter.", "Dirty oil reaches the bearings.", ppm(1, "carrier", "oil filter")),
  c("slide", "Slide valve and solenoids", "Capacity stuck at one level, solenoid not clicking.", "The chiller cannot load or unload.", { words: "slide valve|solenoid" }),
  terminalBox,
];
const evaporator = [
  c("tubes", "Tubes", "Wall loss on eddy current test, scale, rising approach temperature.", "Water enters the refrigerant circuit.", { words: "evaporator tube|tube clean|eddy current" }),
  c("heads", "Water boxes and gaskets", "Drips at the flange, corrosion inside the cover.", "Chilled water leaks.", { words: "water box|end cover|head gasket" }),
  c("insulation", "Insulation", "Sweating, wet or split insulation.", "Corrosion under the insulation and lost cooling.", own(20, "ashrae", "insulation")),
  relief,
  c("flow", "Flow switch", "No trip when the pump is stopped on test.", "The evaporator can freeze and burst.", own(5, "facility", "flow switch")),
];
const expansion = [
  c("body", "Valve body", "Hunting, icing, valve stuck in one position.", "Too much or too little refrigerant.", { words: "valve body" }),
  actuator("The valve stays where it is and superheat drifts."),
  c("drier", "Filter drier", "Temperature drop across it, moisture showing in the sight glass.", "Dirt and moisture reach the valve and the compressor.", ppm(1, "carrier", "filter.?drier|drier")),
  c("glass", "Sight glass", "Bubbles, or a wet colour on the indicator.", "Low charge or moisture goes unseen.", { words: "sight glass" }),
];
const starter = [contactors, overload, isolator, c("terminals", "Cable terminals", "Hot spots on a thermal scan, discoloured insulation.", "A joint burns out and can start a fire.", { words: "cable terminal|lug" })];
const chillerControls = [board, display, pressure, temperature];

export const COMPONENTS: Record<string, Record<string, ComponentDef[]>> = {
  chiller: {
    compressor,
    evaporator,
    condenser: [coilFins, c("tubes", "Tubes", "Oil stains, rubbing at the tube sheets.", "Refrigerant leaks out.", { words: "condenser tube" }), coilJoints],
    fans: [
      c("blades", "Blades", "Cracks at the hub, missing balance weights.", "A blade breaks off and damages the coil.", { words: "fan blade" }),
      c("motor", "Fan motors", "High current, noise, water inside the casing.", "Head pressure climbs on hot days.", own(18, "ashrae", "fan motor")),
      c("guard", "Guards", "Rust, loose fixings.", "Someone can reach a turning blade.", { words: "fan guard" }),
    ],
    valve: expansion,
    starter,
    controls: chillerControls,
    frame: [mounts, c("rails", "Base rails", "Rust under the unit, standing water.", "The frame bends and pipes are strained.", { words: "base rail" })],
  },
  chiller_water: {
    compressor,
    evaporator,
    condenser: [
      c("tubes", "Tubes", "Scale, wall loss on eddy current test, rising approach temperature.", "Cooling water enters the refrigerant circuit.", { words: "condenser tube|tube clean|eddy current" }),
      c("heads", "Water boxes and gaskets", "Drips at the flange, corrosion inside the cover.", "Cooling water leaks onto the plant room floor.", { words: "water box|end cover|head gasket" }),
      relief,
    ],
    valve: expansion,
    starter,
    controls: chillerControls,
    frame: [mounts],
  },
  ahu: {
    fan: [
      c("wheel", "Fan wheel", "Dirt on the blades, cracked welds, rubbing marks.", "The fan goes out of balance and shakes itself apart.", { words: "fan wheel|impeller" }),
      c("scroll", "Fan housing", "Rust, loose inlet cone.", "Air leaks back and flow drops.", { words: "fan housing|scroll" }),
      c("shaft", "Shaft", "Wear at the bearings, loose key.", "The wheel slips or the shaft breaks.", { words: "fan shaft" }),
    ],
    motor: [windings, motorBearings, terminalBox, c("vfd", "Speed drive", "Fan noise, dust on the heat sink, fault history.", "The fan stops, or runs at full speed all the time.", own(15, "facility", "vfd|speed drive|frequency drive|inverter"))],
    belts: [
      c("belt", "Belts", "Cracks, glazing, squeal on start, uneven tension.", "The fan slows down or stops.", { words: "v.?belt|fan belt|drive belt" }),
      c("pulleys", "Pulleys", "Worn grooves, misalignment.", "New belts wear out within weeks.", own(10, "estimate", "pulley|sheave")),
    ],
    bearings: [
      c("drive", "Drive-end bearing", "Heat, noise, grease leaking out.", "The shaft seizes. This end carries the belt pull, so it usually goes first.", { words: "drive.?end bearing" }),
      c("far", "Far-end bearing", "Heat, noise, grease leaking out.", "The shaft drops and the wheel rubs the housing.", { words: "non.?drive.?end bearing|far.?end bearing" }),
    ],
    coil: [coilFins, coilJoints, c("valve", "Control valve", "Passing when shut, leaking gland.", "The supply air is too cold or never cold.", own(20, "facility", "control valve|2.?way valve|3.?way valve")), actuator("The valve stays in one position.")],
    filter: [
      c("pre", "Pre-filters", "Torn media, dust past the frame.", "The bag filters block early.", ppm(0.25, "estimate", "pre.?filter|panel filter|g4")),
      c("bag", "Bag filters", "Pressure drop above the changeover mark, collapsed bags.", "Airflow drops and energy use climbs.", ppm(1, "estimate", "bag filter|f7|f8|hepa")),
      c("gauge", "Pressure drop gauge", "Reads zero with the fan running, blocked tubes.", "Nobody knows when to change the filters.", own(10, "estimate", "filter gauge|magnehelic|differential pressure")),
    ],
    damper: [c("blades", "Blades and seals", "Stuck blades, missing edge seals.", "Outside air leaks in when the unit is off.", { words: "damper blade|blade seal" }), c("linkage", "Linkage", "Loose arms, worn bushes.", "The blades stop following the actuator.", { words: "linkage" }), actuator("Fresh air stays at one setting.")],
    drain: [c("pan", "Drain pan", "Rust, slime, standing water.", "Water overflows into the unit.", { words: "drain pan|drain tray" }), c("trap", "Drain trap", "Dry or blocked trap.", "Air is pulled in and the pan does not empty.", { words: "drain trap|p.?trap" })],
    frame: [c("panels", "Casing panels", "Rust, wet insulation, loose fixings.", "Air leaks and condensation.", { words: "casing panel" }), c("doors", "Door seals", "Flattened or torn rubber, whistling.", "Conditioned air leaks into the plant room.", own(10, "estimate", "door seal|door gasket")), mounts],
  },
  fcu: {
    fan: [c("wheels", "Fan wheels", "Dirt on the blades, wobble.", "Noise and weak airflow.", { words: "blower wheel|fan wheel" }), c("housing", "Fan housings", "Cracks, rubbing marks.", "Noise.", { words: "fan housing" })],
    motor: [windings, c("capacitor", "Run capacitor", "Bulging case, slow start, low reading on a meter.", "The motor hums and does not start.", own(5, "estimate", "capacitor"))],
    coil: [coilFins, coilJoints],
    valve: [c("body", "Valve body", "Passing when shut, leaking gland.", "The room is always cold.", own(20, "facility", "valve body|2.?way valve")), actuator("The valve stays open or shut whatever the thermostat asks.", 5)],
    drain: [c("pan", "Drain pan", "Rust, slime, standing water.", "Water stains the ceiling below.", { words: "drain pan|drain tray" }), c("pipe", "Drain pipe", "Slow flow on a water test.", "The pan overflows.", { words: "drain pipe|drain line" })],
  },
  split: {
    compressor: [windings, c("capacitor", "Run capacitor", "Bulging case, low reading on a meter.", "The compressor hums and trips.", own(5, "estimate", "capacitor")), c("mounts", "Rubber feet", "Split or missing rubber.", "Vibration cracks the pipes.", own(10, "estimate", "rubber feet|rubber mount"))],
    condenser: [coilFins, c("valves", "Service valves", "Oil stains, missing caps.", "Refrigerant leaks away slowly.", { words: "service valve" }), c("casing", "Casing", "Rust, loose panels.", "Water reaches the electrics.", { words: "outdoor casing" })],
    fan: [c("blade", "Fan blade", "Cracks, rubbing on the guard.", "Vibration, then no airflow.", { words: "fan blade" }), c("motor", "Fan motor", "Slow start, hot casing.", "The compressor overheats.", { words: "fan motor" })],
    coil: [coilFins, c("blower", "Blower wheel", "Dirt between the blades.", "Weak airflow and a musty smell.", { words: "blower wheel" }), c("tray", "Drain tray", "Slime, cracks, dripping.", "Water runs down the wall.", { words: "drain tray|drain pan" })],
    pipes: [c("copper", "Copper pipes", "Kinks, rubbing points, corrosion.", "Refrigerant leaks out.", { words: "copper pipe" }), c("insulation", "Pipe insulation", "Cracked by the sun, wet, missing.", "Dripping and lost cooling.", own(10, "estimate", "pipe insulation")), c("flares", "Flare joints", "Oil marks at the nuts.", "The unit loses its charge.", { words: "flare" })],
    controls: [board, c("remote", "Remote or thermostat", "Dead keys, wrong temperature.", "Nobody can control the unit.", { words: "remote|thermostat" })],
  },
  phe: {
    plates: [c("flow", "Flow plates", "Scale, pitting, rising approach temperature.", "The two circuits mix or cooling drops.", { words: "flow plate" }), c("end", "End plates", "Corrosion at the ports.", "Leaks at the connections.", { words: "end plate" })],
    frame: [c("fixed", "Fixed plate", "Rust at the port rings.", "The connections leak.", { words: "fixed plate" }), c("press", "Pressure plate", "Tightened past the length on the nameplate.", "The gaskets are crushed.", { words: "pressure plate" }), c("bars", "Carrying bars", "Rust, plates not sliding.", "The unit cannot be opened for cleaning.", { words: "carrying bar|guide bar" })],
    valves: [c("isolating", "Isolating valves", "Passing when shut, seized handle.", "The unit cannot be isolated for service.", { words: "isolating valve|butterfly valve" }), c("control", "Control valve", "Hunting, passing when shut.", "Supply temperature swings.", { words: "control valve" }), actuator("The valve stops following demand."), c("strainer", "Strainer", "High pressure drop, dirt in the basket.", "Dirt blocks the plates.", ppm(1, "estimate", "strainer"))],
    controls: [temperature, c("meter", "Energy meter", "Reading differs from the bill, dead display.", "Cooling is billed wrongly.", own(10, "estimate", "energy meter|btu meter")), c("gauges", "Pressure gauges", "Needle stuck, broken glass.", "A blocked plate pack goes unseen.", own(10, "estimate", "pressure gauge"))],
  },
  fan: {
    fan: [c("blades", "Blades", "Cracks at the root, dirt, changed pitch.", "A blade breaks off.", { words: "fan blade" }), c("hub", "Hub", "Loose clamp bolts, rust.", "The impeller comes loose on the shaft.", { words: "hub" })],
    motor: [windings, terminalBox],
    mounts: [c("springs", "Springs", "Collapsed or rusted coils.", "Vibration reaches the slab.", { words: "spring" }), c("plates", "Mounting plates", "Rust, loose anchors.", "The fan moves on its base.", { words: "mounting plate|anchor" })],
    flex: [c("fabric", "Fabric", "Tears, hardening, air leaking.", "Air is lost before the duct. On a smoke fan, smoke leaks.", { words: "canvas|fabric" }), c("clamps", "Clamps", "Loose or rusted bands.", "The connector slips off.", { words: "clamp" })],
    starter: [contactors, overload, isolator],
    frame: [c("casing", "Casing", "Rust, dents near the blades.", "The blades rub.", { words: "fan casing" }), c("flanges", "Flanges and bolts", "Loose bolts, perished gasket.", "Air leaks and vibration.", { words: "flange" })],
  },
  generator: {
    engine: [
      c("pistons", "Pistons and liners", "Low compression, blue smoke, oil use.", "The engine needs an overhaul.", { words: "piston|liner" }),
      c("injectors", "Fuel injectors", "Black smoke, uneven running.", "Rough running and lost power.", { words: "injector" }),
      c("turbo", "Turbocharger", "Whistle, oil in the inlet, shaft play.", "The set cannot take full load.", { words: "turbo" }),
      c("starter", "Starter motor", "Slow or noisy cranking.", "The set does not start.", { words: "starter motor" }),
      c("oil", "Oil and filter", "Dark oil, low level, overdue date.", "Bearings wear quickly.", ppm(1, "estimate", "oil filter|engine oil|lube oil")),
      c("pump", "Water pump", "Drips at the weep hole, noise.", "The engine overheats.", { words: "water pump|coolant pump" }),
      c("thermostat", "Thermostat", "Engine runs too cool or too hot.", "The engine shuts down on load.", own(3, "cat", "thermostat|water temperature regulator")),
      c("heater", "Jacket heater", "Engine cold to the touch while on standby.", "Hard starting and slow load acceptance.", { words: "jacket (water )?heater|block heater" }),
    ],
    alternator: [
      c("stator", "Stator windings", "Low insulation resistance, dust, damp.", "The alternator burns out.", { words: "stator" }),
      c("rotor", "Rotor", "Vibration, low insulation resistance.", "No output voltage.", { words: "rotor" }),
      c("avr", "Voltage regulator (AVR)", "Voltage drifts or hunts.", "Wrong voltage reaches the building.", own(10, "estimate", "avr|voltage regulator")),
      c("diodes", "Rotating diodes", "One diode open or shorted on test.", "Voltage collapses under load.", { words: "diode|rectifier" }),
      c("bearing", "Bearing", "Noise, heat, vibration.", "The rotor touches the stator.", { words: "alternator bearing|generator bearing" }),
    ],
    battery: [
      c("cells", "Batteries", "Low voltage while cranking, swelling, leaks.", "The set does not start.", { words: "batter" }),
      c("charger", "Battery charger", "No float voltage, fault lamp.", "The batteries go flat on standby.", own(10, "estimate", "battery charger")),
      c("cables", "Cables and terminals", "Green or white deposits, loose clamps.", "Slow cranking even with good batteries.", { words: "battery cable|battery terminal" }),
    ],
    radiator: [
      c("core", "Core", "Blocked fins, coolant stains.", "The engine overheats.", { words: "radiator core" }),
      c("fan", "Cooling fan", "Cracked blades, loose hub.", "The engine overheats.", { words: "cooling fan" }),
      c("coolant", "Coolant", "Rusty colour, low level, weak inhibitor on test.", "Corrosion inside the engine.", ppm(3, "cat", "coolant|antifreeze")),
    ],
    hoses: [c("top", "Top hose", "Soft spots, bulges, cracks at the clamps.", "Coolant is lost within minutes.", { words: "top hose|upper hose" }), c("bottom", "Bottom hose", "Soft spots, bulges, cracks at the clamps.", "Coolant is lost within minutes.", { words: "bottom hose|lower hose" }), c("belt", "Fan belt", "Cracks, glazing, slack.", "The fan and the charging alternator stop.", { words: "fan belt|drive belt" })],
    fuel: [
      c("tank", "Day tank", "Water at the drain point, rust, sludge.", "Bad fuel stops the engine.", { words: "day tank|fuel tank" }),
      c("filter", "Fuel filters", "Water in the bowl, overdue date.", "The engine starves under load.", ppm(1, "estimate", "fuel filter|water separator")),
      c("lines", "Fuel lines", "Damp joints, rubbing, cracked rubber.", "Air gets in, or fuel leaks near hot metal.", own(10, "estimate", "fuel line|fuel hose")),
    ],
    exhaust: [c("silencer", "Silencer", "Rust holes, rattling baffles.", "Noise and fumes.", { words: "silencer|muffler" }), c("bellows", "Flexible bellows", "Cracks, soot at the joints.", "Exhaust gas in the plant room.", own(10, "estimate", "bellows|flexible exhaust")), c("pipe", "Exhaust pipe and lagging", "Missing lagging, rust, soot.", "Burns and fire risk.", { words: "exhaust pipe|lagging" })],
    controls: [c("controller", "Controller", "Fault history, dead display, left in manual.", "The set does not start on a mains failure.", { words: "controller|control module" }), c("sensors", "Engine sensors", "Oil pressure or temperature reads wrong.", "False shutdowns, or no shutdown when needed.", own(5, "facility", "oil pressure sensor|temperature sensor|speed sensor|sender")), c("breaker", "Output breaker", "Hot spots, failed trip test.", "The set runs but the building stays dark.", own(30, "building", "output breaker|generator breaker"))],
    frame: [mounts, c("rails", "Base rails", "Rust, loose anchor bolts.", "The engine and alternator go out of line.", { words: "base rail" })],
  },
  panel: {
    breakers: [c("body", "Breaker bodies", "Burnt marks, stiff mechanism, slow trip.", "A fault is not cleared.", { words: "circuit breaker|mccb|mcb" }), c("trip", "Trip units", "Failed injection test, wrong setting.", "The breaker trips late or not at all.", own(15, "estimate", "trip unit")), c("lugs", "Outgoing terminals", "Hot spots on a thermal scan, discoloured insulation.", "A joint burns out and can start a fire.", { words: "outgoing terminal|cable lug" })],
    busbar: [c("bars", "Main bars", "Discolouration, dust, corrosion.", "Overheating.", { words: "main bar" }), c("droppers", "Droppers and joints", "Loose bolts, hot joints.", "An arc fault.", { words: "dropper|busbar joint" }), c("supports", "Insulating supports", "Cracks, tracking marks.", "The bars flash over in a fault.", { words: "busbar support|insulator" })],
    main: [c("switch", "Switch body", "Burnt contacts, high contact resistance.", "The panel overheats at the incomer.", { words: "main switch|incomer" }), c("handle", "Handle and interlock", "Stiff handle, door opens while on.", "Someone can reach live parts.", { words: "handle|interlock" })],
    relay: [c("relays", "Relays", "Failed trip test, dead display.", "Earth faults go unnoticed.", { words: "relay" }), c("cts", "Current transformers", "Loose fixing, wrong ratio, cracked case.", "The relay sees the wrong current.", own(30, "estimate", "current transformer"))],
    meter: [c("meters", "Meters", "Blank display, wrong reading.", "Overloads are missed.", { words: "energy meter|ammeter|voltmeter|power meter" }), c("lamps", "Indicator lamps", "Lamp out on a lamp test.", "Nobody sees a lost phase.", own(5, "estimate", "indicator lamp|pilot lamp"))],
    surge: [c("cartridges", "Cartridges", "Red flag showing.", "The next spike goes straight through.", { words: "cartridge" }), c("fuse", "Back-up fuse", "Blown or missing fuse.", "The surge unit is off without anyone knowing.", { words: "spd fuse|surge fuse|back.?up fuse" })],
    frame: [c("door", "Door and seal", "Torn seal, broken lock.", "Dust and water reach live parts.", own(10, "estimate", "door seal|door lock|panel door")), c("earth", "Earth bar", "Loose or corroded connections.", "Metal parts can become live in a fault.", { words: "earth bar|earthing" }), c("glands", "Cable glands", "Open holes, loose glands.", "Dust, insects and moisture get in.", { words: "gland" })],
  },
  ups: {
    battery: [c("blocks", "Battery blocks", "Swelling, leaks, high internal resistance.", "One bad block drops the whole string.", { words: "batter" }), c("links", "Links and terminals", "Loose or corroded links, heat marks.", "Fire risk, or the string goes open.", { words: "battery link|battery terminal" })],
    capacitors: [c("dc", "DC capacitors", "Bulging tops, leaking, high ripple.", "The inverter fails.", { words: "dc capacitor" }), c("ac", "AC filter capacitors", "Hum, distorted output.", "Poor output, then transfer to bypass.", { words: "ac capacitor" })],
    fans: [c("units", "Fan units", "Noise, stopped fan.", "The UPS overheats.", { words: "ups fan|cooling fan" })],
    inverter: [c("modules", "Power modules", "Hot spots, fault codes.", "No protected supply.", { words: "igbt|power module" }), c("heatsink", "Heat sink", "Dust between the fins.", "The modules overheat.", { words: "heat ?sink" }), c("driver", "Driver boards", "Burnt parts, fault codes.", "The modules misfire.", { words: "driver board|gate driver" })],
    bypass: [c("thyristors", "Thyristors", "Failed transfer test, hot spots.", "A UPS fault becomes a power cut.", { words: "thyristor|scr" }), c("maintenance", "Maintenance switch", "Stiff handle, wrong interlock.", "The UPS cannot be serviced without a shutdown.", { words: "maintenance (bypass|switch)" })],
    controls: [display, board],
    frame: [c("filters", "Air filters", "Dust on the grille.", "The UPS runs hot and the batteries age faster.", ppm(1, "estimate", "air filter|dust filter"))],
  },
  pump: {
    impeller: [c("casing", "Volute casing", "Pitting, leaks at the gasket.", "Pressure is lost.", { words: "volute|pump casing" }), c("wheel", "Impeller", "Pitting from cavitation, worn vanes.", "Low flow and vibration.", { words: "impeller" }), c("rings", "Wear rings", "Falling pressure at the same speed.", "Water slips back inside the pump.", own(10, "estimate", "wear ring"))],
    motor: [windings, motorBearings, c("cooling", "Cooling fan and cowl", "Broken fan, blocked cowl.", "The motor overheats.", { words: "motor fan|cowl" }), terminalBox],
    seal: [c("faces", "Seal faces", "Steady drip, scoring.", "Water sprays along the shaft.", { words: "seal face" }), c("spring", "Spring", "Corroded or clogged coils.", "The faces open and the seal leaks.", { words: "seal spring" }), c("orings", "O-rings", "Hard, flattened or swollen rubber.", "Leaks behind the seal.", { words: "o.?ring" })],
    bearings: [c("drive", "Drive-end bearing", "Heat, noise, milky oil.", "The shaft seizes.", { words: "drive.?end bearing" }), c("pumpend", "Pump-end bearing", "Heat, noise, water in the housing.", "The impeller rubs the casing.", { words: "pump.?end bearing" }), c("shaft", "Shaft and sleeve", "Scoring under the seal, bent shaft.", "New seals fail within weeks.", { words: "pump shaft|shaft sleeve" })],
    coupling: [c("hubs", "Coupling halves", "Loose key, cracked hub.", "The motor turns and the pump does not.", { words: "coupling half|coupling hub" }), c("insert", "Rubber insert", "Black dust under the guard, worn lobes.", "Knocking, then lost drive.", own(5, "estimate", "spider|rubber insert|coupling insert|coupling rubber"))],
    valves: [c("isolating", "Isolating valves", "Seized wheel, passing when shut.", "The pump cannot be isolated.", { words: "gate valve|isolating valve|butterfly valve" }), c("check", "Check valve", "Pump spins backwards when stopped.", "Water runs back through the pump.", { words: "check valve|non.?return valve|nrv" }), c("strainer", "Strainer", "Low suction pressure, dirt in the basket.", "The pump starves and cavitates.", ppm(1, "estimate", "strainer")), c("flex", "Flexible joints", "Cracks, bulges in the rubber.", "The joint bursts and floods the room.", own(10, "estimate", "flexible joint|rubber bellow|expansion joint"))],
    gauges: [c("gauge", "Pressure gauge", "Needle stuck, broken glass.", "Low pressure goes unseen.", { words: "pressure gauge" }), c("switch", "Pressure switch", "Wrong cut-in pressure on test.", "The pump does not start when it should.", own(5, "facility", "pressure (switch|sensor|transducer)"))],
    panel: [contactors, c("controller", "Controller", "Left in manual, fault codes.", "No automatic start.", { words: "pump controller" }), c("lamps", "Lamps and selector", "Dead lamps, loose selector.", "Nobody notices the pump is off.", own(5, "estimate", "indicator lamp|selector switch"))],
    frame: [c("anchors", "Anchor bolts", "Loose nuts, rust.", "The pump walks out of line.", { words: "anchor" }), c("base", "Base plate and grout", "Hollow sound, cracks.", "Vibration and misalignment.", { words: "base ?plate|grout" })],
  },
  extinguisher: {
    valve: [c("pin", "Safety pin and seal", "Pin missing, seal broken.", "It may have been used, or can go off by accident.", { words: "safety pin|tamper seal" }), c("lever", "Lever", "Bent or stiff.", "It cannot be squeezed.", { words: "lever" }), c("body", "Valve body", "Corrosion, leaking thread.", "Pressure is lost over time.", { words: "valve body|valve assembly" })],
    hose: [c("tube", "Hose", "Cracks, blockage.", "The agent sprays at the user.", { words: "discharge hose" }), c("horn", "Horn", "Cracks, loose joint.", "On a CO2 unit, frost burns to the hand.", { words: "horn" })],
  },
  facp: {
    board: [c("cpu", "Main board", "Fault codes, corrosion, no spares from the maker.", "The whole panel stops.", { words: "main board|motherboard|cpu" }), c("loops", "Loop cards", "Loop open fault, lost devices.", "Part of the building has no detection.", { words: "loop card" })],
    battery: [c("cells", "Batteries", "Swelling, low voltage, date older than four years.", "No alarm in a power cut.", { words: "batter" })],
    psu: [c("transformer", "Power supply", "Hot, wrong output voltage.", "The panel runs on batteries until they are flat.", { words: "power supply|transformer" }), c("charger", "Charger", "Wrong charging voltage.", "The batteries fail early.", { words: "charger" })],
    display: [c("screen", "Screen", "Dead pixels, dim backlight.", "People lose time finding the fire.", { words: "lcd|screen" }), c("keys", "Keys and lamps", "Stuck keys, lamp out on test.", "The alarm cannot be silenced or reset.", { words: "keypad|key switch" })],
    detectors: [c("heads", "Detector heads", "Dirty chamber, drift warning.", "Late alarms or false alarms.", { words: "detector head|smoke detector|heat detector" }), c("bases", "Bases", "Loose head, corroded contacts.", "A device drops off the loop.", { words: "detector base" }), c("cable", "Loop cable", "Damaged or low-resistance cable.", "Devices are lost beyond the break.", own(30, "estimate", "loop cable"))],
  },
  emergency_light: {
    lamp: [c("leds", "LEDs", "Dim or dead points.", "Too little light on the escape route.", { words: "led" }), c("tray", "Gear tray", "Rust, loose clips.", "The light falls out of its housing.", { words: "gear tray" })],
    driver: [c("unit", "Driver", "Hot casing, no output.", "The light does not come on.", { words: "driver" }), c("test", "Test button and indicator", "Indicator off, button stuck.", "Nobody can test the light.", { words: "test button" })],
  },
  lift: {
    machine: [c("sheave", "Traction sheave", "Worn grooves, ropes sitting low.", "Ropes slip and wear out quickly.", { words: "sheave" }), c("motor", "Hoist motor", "Heat, noise, low insulation resistance.", "The lift stops.", own(18, "ashrae", "hoist motor|traction motor")), c("bearings", "Machine bearings", "Noise, heat, vibration in the car.", "The sheave seizes.", own(10, "estimate", "machine bearing")), c("bed", "Machine bed and pads", "Cracked rubber pads, loose bolts.", "Noise in the flats or offices below.", { words: "machine bed|isolation pad" })],
    brake: [c("lining", "Brake lining", "Lining at the maker's minimum thickness, dust, oil on the drum.", "The car slides past the floor.", own(5, "estimate", "brake (lining|pad|shoe)")), c("coil", "Brake coil", "Slow release, hot coil, over ten years old.", "The brake drags or does not hold.", { words: "brake coil" }), c("spring", "Brake springs", "Corrosion, uneven length.", "Braking force is too low.", { words: "brake spring" })],
    ropes: [c("rope", "Ropes", "Broken wires, rust, thinner than the maker's limit.", "Not safe to run.", { words: "suspension rope|hoist rope|rope" }), c("ends", "Rope anchors", "Uneven tension, cracked sockets, missing split pins.", "One rope carries too much load.", { words: "rope (anchor|socket|termination)" })],
    safety: [c("governor", "Overspeed governor", "Seal broken, rope slipping, overdue test.", "A fast car is not detected.", { words: "governor" }), c("gear", "Safety gear", "Rust, jammed wedges, overdue test.", "The car is not caught if it overspeeds.", { words: "safety gear" })],
    controller: [contactors, c("vsd", "Speed drive", "Fan noise, dust, fault history.", "Rough ride, then no service.", own(15, "facility", "vfd|speed drive|frequency drive|inverter")), board, c("rescue", "Rescue battery", "Fails the rescue test.", "People stay trapped in a power cut.", own(4, "estimate", "rescue battery|ard battery|ups battery"))],
    doors: [c("panels", "Door panels", "Scrapes, dents, gaps.", "Doors stick.", { words: "door panel" }), c("operator", "Door motor and belt", "Slow or jerky doors, worn belt.", "The car is stuck at a floor with its doors shut.", { words: "door (motor|operator|belt)" }), c("rollers", "Rollers and bottom shoes", "Flat spots, noise, doors dragging.", "Doors jump off the track.", own(5, "estimate", "door (roller|shoe)|hanger roller")), c("curtain", "Light curtain", "Doors touch a hand on test.", "Doors close on people.", own(10, "estimate", "light curtain|door (sensor|detector|edge)"))],
    car: [c("cop", "Car panel and buttons", "Dead buttons, dim lights.", "Passengers cannot choose a floor.", { words: "car (operating )?panel|cop|button" }), c("intercom", "Alarm and intercom", "No answer on a test call.", "Trapped people cannot call for help.", own(10, "estimate", "intercom|alarm bell")), c("floor", "Floor and finishes", "Loose floor, damaged panels.", "Trip hazard.", { words: "car floor" }), c("light", "Lights and fan", "Dead lamps, noisy fan.", "A dark, hot car in a breakdown.", { words: "car light|car fan" })],
    rails: [c("rail", "Rails", "Dry, scored or out of line.", "Rough ride.", { words: "guide rail" }), c("shoes", "Guide shoes", "Worn liners, side play in the car.", "The car knocks at every bracket.", own(5, "estimate", "guide (shoe|roller)"))],
    counterweight: [c("weights", "Weights and frame", "Loose weights, rust.", "Poor balance and extra load on the machine.", { words: "counterweight" }), c("buffer", "Pit buffer", "Low oil, rust, slow return.", "A hard stop at the bottom.", { words: "buffer" })],
  },
  heater: {
    tank: [c("shell", "Tank shell", "Damp patches, rust at the seams.", "The tank leaks. It cannot be repaired.", { words: "tank shell" }), c("foam", "Insulation", "Hot casing.", "Wasted energy.", { words: "insulation" })],
    element: [c("rod", "Element", "Scale, low insulation resistance.", "No hot water.", { words: "element" }), c("gasket", "Flange gasket", "Drips at the flange.", "Water reaches the wiring.", { words: "flange gasket" })],
    thermostat: [c("control", "Thermostat", "Water too hot or too cold.", "Scalding, or water cool enough for Legionella.", { words: "thermostat" }), c("cutout", "Safety cut-out", "Does not trip on test.", "The tank can boil.", { words: "cut.?out" })],
    pipes: [c("cold", "Cold inlet valve", "Seized or dripping.", "The heater cannot be isolated.", { words: "inlet valve|isolating valve" }), c("hot", "Hot outlet", "Green marks, drips.", "Water damage.", { words: "hot outlet" })],
  },
  tank: {
    shell: [c("panels", "Wall panels", "Cracks, bulging, sunlight showing through.", "The wall gives way.", { words: "wall panel" }), c("roof", "Roof panels", "Cracks, standing water, gaps.", "Contamination and algae.", { words: "roof panel" }), c("stays", "Internal stays", "Rusted or broken rods.", "The walls bulge under load.", { words: "stay|tie rod" })],
    float: [c("arm", "Arm and float", "Waterlogged ball, bent arm.", "The valve never shuts.", { words: "float ball|float arm" }), c("body", "Valve body", "Passing when shut, worn washer.", "Water runs from the overflow.", { words: "float valve" })],
    level: [c("probe", "Probe", "Scale, stuck reading.", "Pumps run dry or the tank overflows.", { words: "probe" }), c("head", "Transmitter", "Water inside the housing, wrong signal.", "False alarms.", own(5, "facility", "level (transmitter|sensor)"))],
    hatch: [c("cover", "Hatch and lock", "Broken lock, warped cover.", "Anyone can open the water supply.", { words: "hatch|manhole" }), c("vent", "Vent mesh", "Torn or missing mesh.", "Insects and birds get in.", own(5, "estimate", "vent mesh|insect screen")), c("ladder", "Ladder", "Loose rungs, rust.", "Someone falls.", { words: "ladder" })],
    pipes: [c("inlet", "Inlet pipe", "Rust, damp joints.", "Water damage.", { words: "inlet pipe" }), c("outlet", "Outlet and valve", "Seized valve.", "The tank cannot be isolated to clean it.", { words: "outlet (pipe|valve)" })],
  },
};

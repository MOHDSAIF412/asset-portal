/**
 * What each kind of equipment is made of, and how long each part normally lasts.
 * Data only. The rules that use it are in parts.ts and the 3D shapes in part-shapes.ts.
 *
 * Every life figure names its source. "estimate" is a trade rule of thumb with no published table
 * behind it, and the screen says so. CIBSE Guide M is not used: it is a paid document.
 */
import { COMPONENTS, type ComponentDef } from "./part-components";

export const LIFE_SOURCES = {
  ashrae: { label: "ASHRAE median service life", url: "https://www.shipleyenergy.com/wp-content/uploads/2025/09/ASHRAE_Chart_HVAC_Life_Expectancy.pdf" },
  building: { label: "Nominal life expectancy for building components (facility condition schedule)", url: "https://www.menlofire.gov/media/PDF/fca/Appendices/Appendix%204%20-%20Nominal%20Life%20Expectancy.pdf" },
  facility: { label: "Life spans of facility equipment", url: "https://csu.org/hubfs/39606065/Document%20Library/LifeSpansFacilityEquipment.pdf?hsLang=en" },
  vertiv: { label: "Liebert UPS manual, replacement intervals", url: "https://www.manualslib.com/manual/93640/Liebert-1000kva.html?page=107" },
  genset: { label: "Generator Source, starting battery advice", url: "https://generatorsource.com/power-insights/most-standby-generator-failures-start-with-fuel-batteries-or-coolant/" },
  nfpa10: { label: "NFPA 10 test intervals (Minnesota Department of Health summary)", url: "https://www.health.mn.gov/facilities/regulation/engineering/lscfireext24.pdf" },
  bre: { label: "BRE paper on smoke detector replacement", url: "https://bregroup.com/documents/d/bre-group/_10-old-smoke-alarms-and-detectors" },
  fia: { label: "Fire Industry Association", url: "https://www.fia.uk.com/news/blogs/are-your-fire-alarms-still-protecting-you-understanding-when-replacement-is-necessary.html" },
  lift: { label: "Lift contractors quoted in The Cooperator", url: "https://nj.cooperatornews.com/article/a-look-at-elevator-maintenance" },
  emsd: { label: "EMSD Hong Kong, traction lift guideline", url: "https://www.emsd.gov.hk/filemanager/en/content_2566/Guideline_Risk_Assessment_Traction_Lifts.pdf" },
  carrier: { label: "Carrier 19XRV chiller manual, scheduled maintenance", url: "https://www.manualslib.com/manual/833917/Carrier-19xrv.html?page=79" },
  achr: { label: "ACHR News on relief valves, five-year cycle", url: "https://www.achrnews.com/articles/94640-safety-relief-valve-replacement-maintenance-and-installation" },
  cat: { label: "Caterpillar 3500B generator set, standby maintenance intervals", url: "https://mdstad.com/sites/default/files/2020-07/Exhibit%20III%20-%20Maintenance%20Intervals%20Manual.pdf" },
  register: { label: "This asset's design life in the register", url: null },
  estimate: { label: "Trade estimate, not from a published table", url: null },
} as const;
export type LifeSource = keyof typeof LIFE_SOURCES;

export type PartDef = {
  key: string;
  name: string;
  /** Standard life in years. "asset" follows the design life in the register, with a fallback. */
  years: number;
  source: LifeSource;
  /** A test or refill interval set by a code: the environment does not shorten it. */
  interval?: boolean;
  /** Changed as a matter of routine at PPM, so it is never assumed to be as old as the asset. */
  routine?: boolean;
  /** Uses the asset's own design life when one is recorded. */
  followsAsset?: boolean;
  does: string;
  look: string;
  risk: string;
  /** Words that point to this part in a work order's "parts replaced" text. */
  words: string;
  /** What the part is made of. Empty for a part that is checked and changed as one piece. */
  components: ComponentDef[];
};
export type { ComponentDef };
export type ModelDef = { key: string; name: string; parts: PartDef[] };

type Opt = Pick<PartDef, "interval" | "followsAsset" | "routine">;
const p = (key: string, name: string, years: number, source: LifeSource, does: string, look: string, risk: string, words: string, opt: Opt = {}): Omit<PartDef, "components"> => ({ key, name, years, source, does, look, risk, words, ...opt });
const frame = (name: string, years: number, does = "Holds everything together and keeps weather and dust out.") =>
  p("frame", name, years, "register", does, "Corrosion, loose fixings, damaged panels or door seals.", "Rust spreads to the parts it protects, and the unit stops being worth repairing.", "casing|frame|panel|enclosure|cabinet", { followsAsset: true });
const controls = (name = "Controls") => p("controls", name, 15, "ashrae", "Starts, stops and protects the equipment.", "False alarms, sensors out of range, obsolete boards with no spares.", "The unit trips or runs without protection.", "control|controller|thermostat|sensor|pcb|board");
const motor = (name = "Fan motor", risk = "The fan stops and there is no airflow.") => p("motor", name, 18, "ashrae", "Turns electrical power into rotation.", "Hot casing, noisy bearings, rising current, low insulation resistance.", risk, "motor");
const bearings = (risk: string) => p("bearings", "Bearings", 7, "estimate", "Carry the turning shaft.", "Noise, heat, vibration, grease leaking out.", risk, "bearing");
const belts = p("belts", "Drive belts", 2, "estimate", "Pass the motor's turning force to the fan.", "Cracks, glazing, squealing on start, slack belts.", "The fan slows down or stops.", "belt", { routine: true });
const filter = (name = "Air filters") => p("filter", name, 1, "estimate", "Catch dust before it reaches the coil.", "High pressure drop, torn media, dust past the filter.", "The coil blocks, airflow drops and energy use climbs.", "filter", { routine: true });
const drain = p("drain", "Drain pan and pipe", 15, "estimate", "Carries condensate away.", "Rust, slime, standing water, overflow marks.", "Water leaks into the ceiling below.", "drain|tray|condensate");

const chillerCommon = [
  p("compressor", "Compressors", 20, "ashrae", "Pump refrigerant round the circuit. The most expensive part of the chiller.", "High discharge temperature, metal in the oil, rising current, vibration.", "Cooling is lost on that circuit. Replacement usually costs a large share of a new chiller.", "compressor"),
  p("evaporator", "Evaporator", 24, "ashrae", "Cools the chilled water.", "Rising approach temperature, tube wall loss, water in the refrigerant.", "A tube leak lets water into the refrigerant circuit and can write the machine off.", "evaporator|cooler barrel"),
];
const chillerEnd = [
  p("valve", "Expansion valves", 12, "estimate", "Meter refrigerant into the evaporator.", "Hunting superheat, icing, valve stuck in one position.", "Poor cooling and liquid returning to the compressor.", "expansion valve|exv|txv"),
  p("starter", "Starter panel", 17, "ashrae", "Switches and protects the compressor motors.", "Burnt contacts, hot joints on a thermal scan, nuisance trips.", "The compressors cannot start.", "starter|contactor|soft start|electrical panel"),
  controls("Controller and sensors"),
];

const MODELS: { key: string; name: string; parts: Omit<PartDef, "components">[] }[] = [
  {
    key: "chiller",
    name: "Air-cooled chiller",
    parts: [
      ...chillerCommon,
      p("condenser", "Condenser coils", 20, "ashrae", "Reject heat to the outside air.", "Fin corrosion, blocked fins, oil stains at the joints.", "High head pressure, trips on hot days, refrigerant leaks.", "condenser coil|condenser"),
      p("fans", "Condenser fans", 15, "ashrae", "Pull air through the condenser coils.", "Noise, cracked blades, fans not turning.", "Head pressure rises and the chiller unloads or trips.", "condenser fan|fan motor|fan"),
      ...chillerEnd,
      frame("Frame and casing", 20),
    ],
  },
  {
    key: "chiller_water",
    name: "Water-cooled chiller",
    parts: [
      ...chillerCommon,
      p("condenser", "Condenser shell", 24, "ashrae", "Gives the heat to the cooling water.", "Scale, tube wall loss, rising approach temperature.", "High head pressure, then trips. A tube leak floods the circuit.", "condenser"),
      ...chillerEnd,
      frame("Base frame", 23),
    ],
  },
  {
    key: "ahu",
    name: "Air handling unit",
    parts: [
      p("fan", "Supply fan", 25, "ashrae", "Moves the air through the unit and the ducts.", "Vibration, dirt on the blades, cracked welds.", "No air to the area served.", "fan wheel|impeller|blower|supply fan"),
      motor(),
      belts,
      bearings("The shaft seizes and can damage the fan and motor."),
      p("coil", "Cooling coil", 20, "ashrae", "Cools and dries the air.", "Fin corrosion, leaks, green or white marks at the joints.", "Water leaks into the unit and cooling is lost.", "coil"),
      filter(),
      p("damper", "Dampers and actuators", 20, "ashrae", "Control how much fresh and return air enters.", "Blades stuck, linkage loose, actuator not moving.", "Wrong fresh air quantity, poor air quality or wasted energy.", "damper|actuator"),
      drain,
      frame("Casing", 20),
    ],
  },
  {
    key: "fcu",
    name: "Fan coil unit",
    parts: [
      p("fan", "Fan", 20, "ashrae", "Blows room air over the coil.", "Noise, dirt on the blades, wobble.", "No airflow in the room.", "blower|fan wheel|fan"),
      motor(),
      p("coil", "Cooling coil", 20, "ashrae", "Cools the room air.", "Dirty fins, corrosion, damp insulation.", "Weak cooling or a water leak into the ceiling.", "coil"),
      p("valve", "Control valve and actuator", 10, "ashrae", "Lets chilled water through when the room is warm.", "Valve passing when shut, actuator not turning.", "The room is always cold or never cold.", "valve|actuator"),
      filter("Air filter"),
      drain,
      controls("Thermostat"),
      frame("Casing", 20),
    ],
  },
  {
    key: "split",
    name: "Split air conditioner",
    parts: [
      p("compressor", "Compressor", 12, "estimate", "Pumps refrigerant between the two units.", "Hard starting, high current, loud humming.", "No cooling. On an old unit this is usually the point to replace it all.", "compressor"),
      p("condenser", "Outdoor coil", 15, "ashrae", "Rejects heat outside.", "Fin corrosion, sand blockage, oil stains.", "High pressure trips and refrigerant leaks.", "condenser|outdoor coil"),
      p("fan", "Outdoor fan", 15, "ashrae", "Pulls air through the outdoor coil.", "Noise, slow start, cracked blades.", "The compressor overheats.", "outdoor fan|condenser fan|fan"),
      p("coil", "Indoor coil and blower", 15, "ashrae", "Cools the room air.", "Ice, dirt, smell, weak airflow.", "Weak cooling and water dripping indoors.", "indoor coil|evaporator|blower"),
      filter("Air filter"),
      p("pipes", "Refrigerant pipes and insulation", 15, "estimate", "Connect the indoor and outdoor units.", "Perished insulation, dripping, oil at the flare joints.", "Refrigerant leaks out and cooling fades.", "pipe|insulation|refrigerant line"),
      controls("Control board and remote"),
    ],
  },
  {
    key: "phe",
    name: "Plate heat exchanger",
    parts: [
      p("plates", "Plate pack", 20, "estimate", "Passes cooling from the district network to the building.", "Rising approach temperature, scale, pitting.", "The building does not get its cooling. A pinhole mixes the two circuits.", "plate"),
      p("gaskets", "Gaskets", 10, "estimate", "Seal every plate.", "Weeping between plates, hard or flattened rubber.", "The exchanger leaks onto the plant room floor.", "gasket"),
      p("frame", "Frame and pressure plate", 25, "register", "Squeezes the plates together.", "Rust, plate pack tightened past its limit.", "The pack cannot be sealed again.", "frame|pressure plate", { followsAsset: true }),
      p("bolts", "Tightening bolts", 25, "estimate", "Hold the pressure on the plate pack.", "Seized threads, uneven tightening.", "The unit cannot be opened for cleaning.", "bolt|tie rod"),
      p("valves", "Isolating and control valves", 20, "facility", "Control and shut off the flow.", "Valve passing, seized handle, actuator fault.", "The unit cannot be isolated for service.", "valve|actuator"),
      p("insulation", "Insulation jacket", 20, "ashrae", "Stops heat gain and sweating.", "Wet or missing insulation, condensation.", "Corrosion under the insulation and wasted cooling.", "insulation|jacket"),
      controls("Sensors and energy meter"),
    ],
  },
  {
    key: "fan",
    name: "Ventilation fan",
    parts: [
      p("fan", "Impeller", 20, "ashrae", "Moves the air.", "Vibration, dirt or grease build-up, cracked blades.", "No extract. For a smoke fan, no smoke control in a fire.", "impeller|blade|fan wheel"),
      motor("Motor"),
      bearings("The shaft seizes and the fan stops."),
      p("mounts", "Vibration mounts", 10, "estimate", "Stop vibration reaching the building.", "Split rubber, collapsed springs.", "Noise complaints and cracked ductwork.", "mount|isolator|spring"),
      p("flex", "Flexible connectors", 10, "estimate", "Join the fan to the duct without passing vibration.", "Tears, air leaking, perished fabric.", "Air is lost before it reaches the duct.", "flexible|connector|canvas"),
      p("starter", "Starter and isolator", 17, "ashrae", "Switches and protects the motor.", "Burnt contacts, trips, loose handle.", "The fan cannot start.", "starter|contactor|isolator"),
      frame("Fan casing", 20),
    ],
  },
  {
    key: "generator",
    name: "Standby generator",
    parts: [
      p("engine", "Diesel engine", 20, "ashrae", "Drives the alternator.", "Hard starting, smoke, low oil pressure, oil leaks.", "No standby power when the mains fails.", "engine|piston|injector|turbo"),
      p("alternator", "Alternator", 20, "building", "Makes the electricity.", "Low insulation resistance, hot bearings, unstable voltage.", "The engine runs but gives no usable power.", "alternator|avr|stator|rotor"),
      p("battery", "Starting batteries", 4, "genset", "Crank the engine.", "Corroded terminals, slow cranking, low voltage under load.", "The set does not start. This is a common cause of generator failure.", "batter"),
      p("radiator", "Radiator and fan", 15, "estimate", "Cools the engine.", "Blocked fins, coolant stains, fan belt wear.", "The engine overheats and shuts down on load.", "radiator|cooling fan"),
      p("hoses", "Coolant hoses and belts", 3, "cat", "Carry coolant and drive the fan.", "Cracks, soft spots, bulges, glazing.", "Coolant is lost and the engine shuts down.", "hose|belt"),
      p("fuel", "Fuel tank and filters", 20, "estimate", "Store and clean the diesel.", "Water in the fuel, sludge, damp joints.", "Blocked filters stop the engine under load.", "fuel|diesel tank"),
      p("exhaust", "Exhaust and silencer", 15, "estimate", "Takes hot gas outside.", "Rust holes, soot at the joints, missing lagging.", "Fumes and heat in the plant room.", "exhaust|silencer|muffler"),
      controls("Control panel"),
      p("frame", "Base frame and mounts", 25, "register", "Carries the set and absorbs vibration.", "Rust, collapsed mounts.", "Misalignment between the engine and the alternator.", "frame|mount|canopy", { followsAsset: true }),
    ],
  },
  {
    key: "panel",
    name: "Electrical panel",
    parts: [
      p("breakers", "Circuit breakers", 30, "building", "Disconnect a circuit when it faults.", "Hot spots on a thermal scan, slow trip on test, burnt smell.", "A fault is not cleared. That is a fire and shock risk.", "breaker|mccb|acb|mcb"),
      p("busbar", "Busbars", 30, "building", "Carry the main current.", "Discolouration, hot joints, loose bolts.", "An arc fault takes out the whole panel.", "busbar|bus bar"),
      p("main", "Main switch", 30, "building", "Isolates the whole panel.", "Stiff handle, burnt contacts, overdue test.", "The panel cannot be made safe to work on.", "main switch|incomer|isolator|changeover"),
      p("relay", "Protection and earth leakage relays", 15, "estimate", "Detect faults and tell the breakers to trip.", "Failed trip test, wrong settings, dead display.", "Faults go unnoticed.", "relay|elr|earth leakage"),
      p("meter", "Meters and indicators", 15, "ashrae", "Show voltage, current and energy.", "Blank display, blown lamps, wrong readings.", "Overloads are missed.", "meter|indicator|lamp"),
      p("surge", "Surge protection", 10, "estimate", "Absorbs voltage spikes.", "Red flag showing, blown cartridge.", "Spikes reach the equipment downstream.", "surge|spd"),
      frame("Enclosure", 30, "Keeps people away from live parts, and dust and water out."),
    ],
  },
  {
    key: "ups",
    name: "UPS",
    parts: [
      p("battery", "Batteries", 8, "vertiv", "Supply the load when the mains fails.", "Swelling, leaking, high internal resistance, short run time.", "The load drops the moment the mains fails.", "batter"),
      p("capacitors", "Capacitors", 6, "vertiv", "Smooth the power inside the UPS.", "Bulging tops, leaking, hum, capacitance down 5%.", "The UPS fails to bypass, sometimes with smoke.", "capacitor"),
      p("fans", "Cooling fans", 6, "vertiv", "Keep the electronics cool.", "Noise, stopped fan, over-temperature alarm.", "The UPS overheats and shuts down.", "fan"),
      p("inverter", "Rectifier and inverter", 15, "estimate", "Turn mains into battery power and back.", "Alarm history, hot spots, output distortion.", "No protected supply.", "inverter|rectifier|igbt|power module"),
      p("bypass", "Static bypass switch", 15, "estimate", "Moves the load to mains if the UPS fails.", "Failed transfer test.", "A UPS fault becomes a power cut.", "bypass|static switch"),
      controls("Display and control board"),
      frame("Cabinet", 15),
    ],
  },
  {
    key: "pump",
    name: "Pump set",
    parts: [
      p("impeller", "Pump casing and impeller", 20, "ashrae", "Moves the water.", "Low pressure on test, vibration, pitting.", "Not enough flow or pressure.", "impeller|volute|pump head|casing"),
      motor("Motor or driver", "The pump does not run."),
      p("seal", "Mechanical seal or gland", 5, "estimate", "Stops water leaking along the shaft.", "Dripping, water under the pump, scored shaft.", "A leak that reaches the bearings and motor.", "seal|gland|packing"),
      bearings("The shaft seizes and the pump stops."),
      p("coupling", "Coupling", 10, "estimate", "Joins the motor to the pump.", "Worn rubber, dust under the guard, misalignment.", "The motor turns and the pump does not.", "coupling|spider"),
      p("valves", "Valves and pipework", 20, "facility", "Isolate the pump and stop backflow.", "Seized valve, passing check valve, rust.", "Water runs backwards or the pump cannot be isolated.", "valve|strainer|pipe"),
      p("gauges", "Pressure switches and gauges", 10, "estimate", "Start the pump and show the pressure.", "Wrong cut-in pressure, stuck needle.", "The pump does not start when it should.", "gauge|pressure switch|transducer"),
      p("panel", "Control panel", 15, "ashrae", "Starts, stops and alarms the pump.", "Failed lamps, burnt contacts, left in manual.", "No automatic start.", "panel|starter|contactor|controller"),
      p("frame", "Base frame", 20, "register", "Holds the pump and motor in line.", "Rust, loose bolts, cracked grout.", "Misalignment that eats seals and bearings.", "base|frame", { followsAsset: true }),
    ],
  },
  {
    key: "extinguisher",
    name: "Fire extinguisher",
    parts: [
      p("cylinder", "Cylinder pressure test", 5, "nfpa10", "Holds the agent under pressure.", "Dents, rust, test date missing.", "The cylinder can burst or fail when used.", "cylinder|hydrostatic|hydro test", { interval: true }),
      p("agent", "Agent and internal check", 5, "nfpa10", "Puts the fire out.", "Low weight or pressure, caked powder.", "The extinguisher does not work when someone needs it.", "refill|recharge|agent|powder|co2", { interval: true }),
      p("valve", "Valve and trigger", 10, "estimate", "Releases the agent.", "Stiff lever, missing pin or seal, corrosion.", "It cannot be operated.", "valve|trigger|lever|pin"),
      p("hose", "Hose and horn", 10, "estimate", "Aims the agent at the fire.", "Cracks, blockage, loose horn.", "The agent sprays the wrong way.", "hose|horn|nozzle"),
      p("label", "Label and service tag", 10, "estimate", "Tells people what it is for and when it was checked.", "Faded text, missing tag.", "The wrong type is used on a fire.", "label|tag"),
    ],
  },
  {
    key: "facp",
    name: "Fire alarm panel",
    parts: [
      p("board", "Main board and loop cards", 15, "building", "Watch every detector and raise the alarm.", "Loop faults, lost devices, no spares from the maker.", "Part of the building has no fire detection.", "loop card|main board|motherboard|cpu"),
      p("battery", "Standby batteries", 4, "fia", "Keep the alarm working in a power cut.", "Battery fault, swelling, date older than four years.", "No fire alarm during a power cut.", "batter"),
      p("psu", "Power supply and charger", 15, "building", "Feeds the panel and charges the batteries.", "Charger fault, wrong charging voltage.", "The batteries go flat without warning.", "power supply|charger|psu"),
      p("display", "Display and keypad", 15, "building", "Shows where the alarm is.", "Dead pixels, stuck buttons.", "People lose time finding the fire.", "display|keypad|lcd"),
      p("detectors", "Detectors on the loop", 15, "bre", "Sense smoke and heat.", "Dirty chamber, drift warnings, false alarms.", "Late alarm or constant false alarms.", "detector|sensor"),
      p("sounders", "Sounders", 15, "building", "Warn people to leave.", "Weak sound, silent on test.", "People do not hear the alarm.", "sounder|bell|horn|strobe"),
      frame("Cabinet", 15),
    ],
  },
  {
    key: "emergency_light",
    name: "Emergency light",
    parts: [
      p("battery", "Battery", 4, "estimate", "Keeps the light on in a power cut.", "Fails the full-duration test, swelling.", "The escape route goes dark.", "batter"),
      p("lamp", "LED or lamp", 10, "estimate", "Lights the way out.", "Dim, flickering or dead.", "The escape route goes dark.", "lamp|led|tube"),
      p("driver", "Charger and driver", 10, "estimate", "Charges the battery and drives the light.", "Charge lamp off, hot casing.", "The battery never charges.", "driver|charger|ballast|inverter"),
      p("cover", "Diffuser and sign", 15, "estimate", "Spreads the light and shows the direction.", "Yellowed, cracked, wrong arrow.", "The sign cannot be read.", "diffuser|cover|legend|sign"),
      frame("Housing", 20),
    ],
  },
  {
    key: "lift",
    name: "Traction lift",
    parts: [
      p("machine", "Traction machine", 20, "building", "Raises and lowers the car.", "Noise, oil leaks, worn sheave grooves.", "The lift is out of service for weeks.", "machine|sheave|gearbox|traction motor"),
      p("brake", "Machine brake", 10, "emsd", "Holds the car at the floor.", "Worn lining, slow release, brake coil over ten years old.", "The car can move when it should not. Take the lift out of service.", "brake"),
      p("ropes", "Suspension ropes", 12, "lift", "Carry the car and the counterweight.", "Broken wires, rust, diameter under 90% of new.", "Not safe to run. The lift must be stopped.", "rope"),
      p("safety", "Safety gear and governor", 20, "estimate", "Stops the car if it goes too fast.", "Broken seal, rust, overdue drop or overspeed test.", "Nothing catches the car. Take the lift out of service.", "governor|safety gear"),
      p("controller", "Controller and drive", 20, "building", "Decides where the car goes and how fast.", "Random stops, poor levelling, no spares.", "Breakdowns with people inside.", "controller|drive|inverter|vfd"),
      p("doors", "Door operator and gear", 20, "building", "Opens and closes the doors.", "Doors re-opening, slow, scraping.", "Most trapped-passenger calls start here.", "door"),
      p("car", "Car interior", 10, "building", "Carries passengers.", "Scratches, dead buttons, worn floor.", "Looks neglected. Dead buttons strand people.", "car interior|cabin|button|cop"),
      p("rails", "Guide rails and shoes", 25, "estimate", "Keep the car straight.", "Rough ride, dry rails, worn shoes.", "Vibration and noise in the car.", "rail|guide shoe|roller"),
      p("cable", "Travelling cable", 15, "estimate", "Takes power and signals to the car.", "Kinks, worn sheath, faults at one height.", "The car loses power or signals.", "travelling cable|traveling cable|trailing cable"),
      p("counterweight", "Counterweight and buffer", 30, "estimate", "Balances the car and catches an overrun.", "Rust, loose weights, low buffer oil.", "Poor balance or no protection at the bottom.", "counterweight|buffer"),
    ],
  },
  {
    key: "heater",
    name: "Water heater",
    parts: [
      p("tank", "Tank and lining", 10, "building", "Holds the hot water.", "Rusty water, damp patches, weeping seams.", "The tank leaks. It cannot be repaired.", "tank|cylinder"),
      p("element", "Heating element", 6, "estimate", "Heats the water.", "Slow heating, scale, earth leakage trips.", "No hot water.", "element"),
      p("anode", "Sacrificial anode", 4, "estimate", "Rusts in place of the tank.", "Worn to the wire.", "The tank starts to rust from inside.", "anode"),
      p("thermostat", "Thermostat and cut-out", 10, "estimate", "Controls the water temperature.", "Water too hot or too cold.", "Scalding, or water cool enough for Legionella to grow.", "thermostat|cut-out|cutout"),
      p("relief", "Safety relief valve", 5, "estimate", "Lets pressure out before the tank bursts.", "Constant dripping, stuck on test.", "The tank can burst.", "relief|safety valve|prv"),
      p("pipes", "Connections and valves", 15, "estimate", "Bring water in and out.", "Green marks, drips, seized valve.", "Water damage.", "pipe|connection|valve"),
    ],
  },
  {
    key: "tank",
    name: "Water tank",
    parts: [
      p("shell", "Tank panels", 25, "register", "Hold the water.", "Cracks, bulging, algae, sunlight showing through.", "Water loss or contaminated water.", "panel|tank|shell", { followsAsset: true }),
      p("seals", "Joints and sealant", 10, "estimate", "Seal the panels together.", "Weeping joints, perished sealant.", "Steady leaks onto the slab.", "sealant|gasket|joint"),
      p("float", "Float valve", 7, "estimate", "Stops the tank overfilling.", "Water running from the overflow.", "The tank overflows or runs dry.", "float|ball valve"),
      p("level", "Level sensor", 10, "estimate", "Warns when the level is wrong.", "Stuck reading, false alarms.", "The pumps run dry with no warning.", "level|sensor|probe"),
      p("hatch", "Hatch, vent and ladder", 20, "estimate", "Give safe access and keep insects out.", "Broken lock, torn mesh, rust.", "Contamination, or a fall.", "hatch|manhole|ladder|vent"),
      p("pipes", "Pipework and valves", 20, "facility", "Fill, drain and isolate the tank.", "Rust, seized valve.", "The tank cannot be isolated to clean it.", "pipe|valve"),
    ],
  },
];
export const PART_MODELS: ModelDef[] = MODELS.map((m) => ({ ...m, parts: m.parts.map((x) => ({ ...x, components: COMPONENTS[m.key]?.[x.key] ?? [] })) }));

/**
 * Which model an asset gets, tried in order against one text at a time. Order matters: "fan coil"
 * has to win over "fan", and "chiller pump" is a pump.
 */
export const MODEL_RULES: [RegExp, string][] = [
  [/\bpumps?\b|\bpmp\b|booster|\bboost\b/, "pump"],
  [/water.?cooled.*chiller|centrifugal chiller|chiller.*water.?cooled/, "chiller_water"],
  [/chiller/, "chiller"],
  [/fan.?coil|\bfcus?\b/, "fcu"],
  [/\bf?ahus?\b|air.?handling/, "ahu"],
  [/\bsplit\b|\bdx unit|air.?conditioner/, "split"],
  [/heat exchanger|\bphe\b|\bets\b|energy transfer/, "phe"],
  [/generator|\bgenset\b|\bdg\b/, "generator"],
  [/\bups\b|uninterrupt/, "ups"],
  [/fire alarm|\bfacp\b|alarm panel/, "facp"],
  [/emergency.*light|exit (light|sign)|exit luminaire/, "emergency_light"],
  [/extinguisher/, "extinguisher"],
  [/distribution board|switchboard|switchgear|\b(mdb|smdb|db|mcc|ats)\b|transfer switch|electrical panel/, "panel"],
  [/\blifts?\b|elevator/, "lift"],
  [/water heater|\bheaters?\b|calorifier|geyser/, "heater"],
  [/water tank|storage tank|\btanks?\b/, "tank"],
  [/\bfans?\b/, "fan"],
];

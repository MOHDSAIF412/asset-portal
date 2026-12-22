/*
 * Sign-in picture: a section through a tower at dusk, showing the plant this portal looks after.
 * Chillers and tank on the roof, lift shaft, air handlers per floor, generator and pumps in the basement.
 */
const FLOORS = Array.from({ length: 9 }, (_, i) => 236 + i * 56);
// Lit rooms per floor (index of bay), chosen by eye so the facade looks lived in.
const LIT = [[1, 4], [0, 2, 5], [3], [0, 1, 4, 5], [2, 5], [1, 3], [0, 4], [2, 3, 5], []];
const BAYS = [0, 1, 2, 4, 5, 6];

export function TowerSection() {
  const x0 = 232;
  const bay = 48;
  return (
    <svg viewBox="0 0 800 960" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 h-full w-full">
      <defs>
        <linearGradient id="dusk" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#072627" />
          <stop offset="0.72" stopColor="#0F5650" />
          <stop offset="1" stopColor="#1A8578" />
        </linearGradient>
        <linearGradient id="room" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FBD9A5" />
          <stop offset="1" stopColor="#F2A65A" />
        </linearGradient>
      </defs>
      <rect width="800" height="960" fill="url(#dusk)" />
      <circle cx="640" cy="170" r="46" fill="#F6E3C4" opacity="0.9" />
      {/* skyline, far to near */}
      <path d="M0 740V520h70v-60h54v90h60V430h46v310zM560 740V470h50v-70h36v110h70v-60h84v290z" fill="#0E4A46" />
      <path d="M0 740V610h96v-50h70v180zM596 740V580h84v60h120v100z" fill="#0A3A39" />
      {/* tower */}
      <rect x={x0 - 14} y="222" width={bay * 7 + 28} height="518" fill="#0B3435" />
      <rect x={x0 - 14} y="222" width="8" height="518" fill="#2C8F84" />
      {FLOORS.map((y, f) => (
        <g key={y}>
          {BAYS.map((b, i) => (
            <rect key={b} x={x0 + b * bay + 4} y={y} width={bay - 8} height="36" rx="2" fill={LIT[f].includes(i) ? "url(#room)" : "#15504C"} />
          ))}
          {/* fan coil and duct above each floor */}
          <rect x={x0} y={y - 9} width={bay * 3} height="4" fill="#3FA296" />
          <rect x={x0 + bay * 4} y={y - 9} width={bay * 3} height="4" fill="#3FA296" />
        </g>
      ))}
      {/* lift shaft and car */}
      <rect x={x0 + bay * 3 + 4} y="222" width={bay - 8} height="600" fill="#061E1F" />
      <path d={`M${x0 + bay * 3.5} 222V452`} stroke="#6BB5AB" strokeWidth="2" />
      <rect x={x0 + bay * 3 + 9} y="452" width={bay - 18} height="42" rx="2" fill="#CFE7E3" />
      <path d={`M${x0 + bay * 3.5} 454v38`} stroke="#0B3435" strokeWidth="2" />
      {/* roof plant */}
      <rect x={x0 - 24} y="212" width={bay * 7 + 48} height="12" fill="#2C8F84" />
      {[0, 1].map((k) => (
        <g key={k} transform={`translate(${x0 + 4 + k * 104} 164)`}>
          <rect width="92" height="48" rx="3" fill="#CFE7E3" />
          <rect y="36" width="92" height="12" fill="#8FC2BB" />
          {[18, 46, 74].map((c) => (
            <g key={c}>
              <circle cx={c} cy="18" r="11" fill="#0B3435" />
              <path d={`M${c - 8} 18h16M${c} 10v16`} stroke="#6BB5AB" strokeWidth="2.5" />
            </g>
          ))}
        </g>
      ))}
      <path d={`M${x0 + 226} 212v-14h12v-54h84v54h12v14z`} fill="#6BB5AB" />
      <path d={`M${x0 + 226} 212v-14h12v-54h20v68z`} fill="#A3D1CA" />
      {/* ground and basement */}
      <rect y="740" width="800" height="220" fill="#061E1F" />
      <rect y="740" width="800" height="8" fill="#2C8F84" />
      <rect x="150" y="764" width="500" height="112" fill="#0E4240" />
      <rect x="150" y="868" width="500" height="8" fill="#2C8F84" />
      <rect x={x0 + bay * 3 + 4} y="740" width={bay - 8} height="128" fill="#061E1F" />
      {/* generator */}
      <rect x="176" y="808" width="124" height="60" rx="3" fill="#F2A65A" />
      <rect x="176" y="852" width="124" height="16" fill="#C97A2B" />
      <path d="M192 822h42M192 832h42M192 842h42" stroke="#8A4F16" strokeWidth="4" />
      <circle cx="272" cy="832" r="13" fill="#0B3435" />
      <path d="M288 808v-26h84" fill="none" stroke="#C3CECB" strokeWidth="6" />
      {/* pumps and header */}
      <path d="M452 868V796h170v72M508 796v72M566 796v72" fill="none" stroke="#C4321F" strokeWidth="9" strokeLinejoin="round" />
      {[480, 537, 594].map((c) => (
        <g key={c}>
          <circle cx={c} cy="848" r="17" fill="#CFE7E3" />
          <circle cx={c} cy="848" r="7" fill="#0B3435" />
        </g>
      ))}
    </svg>
  );
}

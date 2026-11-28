// Per-car recipes for prep-car.mjs. One entry per model id in contracts/layout.json parking[].model,
// plus test entries that exercise the pipeline on free models.
//
// Fields
//   source      file under twin/cars/source/<id>/ (glb, gltf, fbx, obj, blend; non-glTF goes through Blender);
//               null finds the one model file (or zip) there
//   spec        official dimensions in meters, with the page they came from
//   axes        { up, nose } of the SOURCE file, e.g. { up: '+z', nose: '-y' }; output is Y up, nose +Z
//   remove      node-name regexes; matching subtrees are dropped (engines, LODs, props, plates)
//   removeMaterials  material-name regexes; matching primitives are dropped
//   roles       [regex, role] pairs tried in order against "<material name>" then node names
//               (first match wins; role 'drop' deletes). Roles are the 11 names in ROLE_NAMES.
//   nodeRoles   [regex, role, materialRegex?] tried first, against each node name and the full node path
//               ("GRP_Lights_F/LensLHL"); the optional material regex narrows it. Pseudo-roles:
//               'light' is split per triangle into headlight (front half) / taillight (rear half);
//               'wheel' (wheel parts only) is split into tire / rim by distance from the axle (tireRatio).
//   fallbackRole  role for anything unmatched (omit to fail loudly and list what is unmatched)
//   wheels      regex for wheel parts (rim, tire, disc). Parts are grouped by quadrant into
//               wheel_fl/fr/rl/rr after orientation. Calipers must NOT match (they do not spin).
//   fit         { width, height }: scale the body to the spec width/height when the source's
//               proportions are off (wheels stay round). Use only after checking the source.
//   paint       { color: '#rrggbb', metallic, roughness }
//   caliper     '#rrggbb'
//   badges      'keep' | 'blank' | 'remove' (follow the license)
//   budget      max triangles (default 150000)

export const ROLE_NAMES = [
  'paint', 'glass', 'chrome', 'trim', 'tire', 'rim', 'caliper', 'headlight', 'taillight', 'interior', 'badge',
];

export const CARS = {
  // --- Real cars ----------------------------------------------------------------------------------
  // Models: the #1 pick for M5, X5 and Revuelto; for the Taycan Aayush downloaded the free
  // mihailhamanovich model instead (older generation). Colors from Aayush, 2026-11-28.
  // Licenses are not a concern (private app). source: null = auto-detect the file in source/<id>/.
  bmw_m5: {
    model: { title: '2025 BMW M5 Sedan', author: 'ddiaz-design', url: 'https://sketchfab.com/3d-models/4ab34c43bada482b8e467be97ebaeba3', license: 'CC BY-NC-SA 4.0 (labeled; based on a CSR2 game model)', price: 'free' },
    source: null,
    spec: { length: 5.096, width: 1.970, height: 1.510, ref: 'BMW Group, The all-new BMW M5: Specifications, 06/2024' },
    axes: { up: '+y', nose: '+z' },
    // CSR2 export: one material per zone, texture atlases, head and tail lights in one mesh.
    removeMaterials: [/EngineA_Material/, /ManufacturerPlate/],
    roles: [
      [/Paint_Material/, 'paint'],
      [/Window_Material/, 'glass'],
      [/red_glass|LightA_Material|^Light_emis$|^gold$|^purple$/, 'light'],
      [/Calliper/, 'caliper'],
      [/Wheel1A/, 'wheel'],
      [/Interior|^emis$/, 'interior'],
      [/BadgeA_Material/, 'badge'],
      [/Coloured|Carbon|Base_Material|Grille/, 'trim'],
    ],
    wheels: /Wheel1A|Calliper/,
    tireRatio: 0.8,
    lampCovers: 0.58, // headlight covers are part of the window mesh; drop glass below 58% of height
    badges: 'keep',
    paint: { color: '#7d8287', metallic: 0.6, roughness: 0.3 }, // grey (Brooklyn Grey metallic look)
    caliper: '#c8102e', // red
  },
  bmw_x5: {
    model: { title: '2024 Bmw X5 xDrive40i', author: 'ddiaz-design', url: 'https://sketchfab.com/3d-models/b453ba441ff04f9290955d09c3d46b9f', license: 'CC BY-NC-SA 4.0 (labeled; based on a Racing Master game model)', price: 'free' },
    source: null,
    spec: { length: 4.935, width: 2.004, height: 1.765, ref: 'BMW Group, The new BMW X5: Specifications, 02/2023' },
    axes: { up: '+y', nose: '+z' },
    removeMaterials: [/^ENGINE/, /^PLASTIC_ENGINE$/],
    nodeRoles: [
      [/Ani_Wheel_Caliper/, 'caliper'],
    ],
    roles: [
      [/^CARPAINT$/, 'paint'],
      [/^GLASS_LIGHT$/, 'drop'], // clear lamp covers: tinted glass would hide the lamps under them
      [/^(WINDOWS|D_Glass)$/, 'glass'],
      [/^(Red_Glass|x5dummy_material_0_040|x5dummy_material_39)$/, 'light'],
      [/^TIRE$/, 'tire'],
      [/^(material|DISK)$/, 'rim'],
      [/^BADGES$/, 'badge'],
      [/^(INT_MAT|Plastic_INT|LEATHER|INT_A|STIT|Fabric|grille_INT_1|Speaker|Speaker_1|Grille_Int)$/, 'interior'],
      [/^(x5dummy_material_7|grille|CHASSIS)$/, 'trim'],
    ],
    wheels: /SK_Tyre|Ani_Wheel_FR|Ani_Disc_Scale/,
    badges: 'keep',
    paint: { color: '#f2f2ee', metallic: 0.0, roughness: 0.3 }, // Alpine White (solid)
    caliper: '#1f4aa8', // blue (M Sport brake blue)
  },
  porsche_taycan: {
    model: { title: 'Porshe Taycan', author: 'mihailhamanovich', url: 'https://sketchfab.com/3d-models/c6004141452e4d3ab048bf0fee52666d', license: 'CC BY 4.0', price: 'free', note: '2020 to 2024 (pre-facelift) body' },
    source: null,
    // Pre-facelift and facelift Turbo S differ by about 1 mm in length.
    spec: { length: 4.962, width: 1.966, height: 1.378, ref: 'Porsche newsroom, Taycan Turbo S technical data' },
    axes: { up: '+y', nose: '+z' },
    remove: [/^pPlane47$/], // rear plate
    nodeRoles: [
      // The whole headlight unit is the lamp (it glows when lit), minus its clear cover.
      [/^polySurface1359$/, 'drop', /^Glass_headlight$/],
      [/^polySurface1359$/, 'light'],
      [/^polySurface159[68]$/, 'wheel'], // wheel center caps
      [/^polySurface(1534|1597)$/, 'caliper', /^brake$/],
      [/^polySurface(1534|1597)$/, 'wheel'],
      [/^polySurface379$/, 'trim'], // black glass of the rear light bar
    ],
    roles: [
      [/^corpus1$/, 'paint'],
      [/^Glass_headlight$/, 'drop'], // clear lamp covers: tinted glass would hide the lamps under them
      [/^(glass2|Black_glass1)$/, 'glass'],
      // The LED strips sit deep in the housing, so the housing is part of the lamp (glows when lit).
      [/^(headlight_white_color|red_headlight|Headlight_metal1)$/, 'light'],
      [/^MIRROR$/, 'chrome'],
      [/^(SKIN|Potolok1)$/, 'interior'],
      [/^znack1$/, 'badge'],
      [/^(Black_plastick1|Carbon_black1|Black_metal1|glass_specular|White_plastick1)$/, 'trim'],
    ],
    wheels: /^polySurface(1534|1597|1596|1598)$/,
    tireRatio: 0.78,
    badges: 'keep',
    paint: { color: '#9dbdd6', metallic: 0.5, roughness: 0.3 }, // pastel blue (Frozen Blue metallic look)
    caliper: '#1b2a4a', // navy
  },
  lamborghini_revuelto: {
    model: { title: 'Lamborghini Revuelto', author: 'Anatolian Studios', url: 'https://sketchfab.com/3d-models/099b60042519463ead19ce054d479724', license: 'CC BY 4.0', price: 'free' },
    source: null,
    spec: { length: 4.947, width: 2.033, height: 1.160, ref: 'Top Gear / CarExpert (no official page found)' },
    axes: { up: '+y', nose: '+z' },
    remove: [/^PlateUS_/],
    nodeRoles: [
      [/^CTRL_Wheel_/, 'caliper', /^M_Caliper$/],
      [/^CTRL_Wheel_/, 'wheel'],
      [/GRP_Lights_[FR]\/.*(Glass|Lens|Emitter|Bulbs)/, 'light'],
      [/^GRP_Interior$/, 'interior'],
      [/^GRP_Engine$/, 'glass', /GlassClear/],
      [/^GRP_Engine$/, 'trim'],
    ],
    roles: [
      [/^(car_paint_v3_03|M_CarPaint)$/, 'paint'],
      [/^(M_GlassClear|M_GlassSide)$/, 'glass'],
      [/^(M_Chrome|M_Mirror)$/, 'chrome'],
      [/^M_Badge/, 'badge'],
    ],
    fallbackRole: 'trim',
    wheels: /^CTRL_Wheel_/,
    tireRatio: 0.79,
    badges: 'keep',
    paint: { color: '#ee5f12', metallic: 0.5, roughness: 0.3 }, // orange (Arancio Borealis look)
    caliper: '#141414', // black
  },

  // --- Pipeline tests on free models (Khronos glTF-Sample-Assets) -------------------------------
  // CC0. A toy car in a glass display case; exercises junk removal and scaling of a single-material mesh.
  test_toycar: {
    source: 'ToyCar.glb',
    url: 'https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/ToyCar',
    license: 'CC0 1.0',
    spec: { length: 5.096, ref: 'M5 length used as a stand-in; width and height not checked' },
    axes: { up: '+y', nose: '+z' },
    remove: [/^Fabric$/, /^Glass$/, /^Camera/],
    nodeRoles: [[/^ToyCar$/, 'paint']],
    paint: { color: '#f2f2ee', metallic: 0.0, roughness: 0.3 },
    budget: 60000,
  },
  // CC BY 4.0, Eric Chadwick / Darmstadt Graphics Group. A realistic car with separate wheels and lights.
  test_carconcept: {
    source: 'CarConcept.glb',
    url: 'https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept',
    license: 'CC BY 4.0, Eric Chadwick, Darmstadt Graphics Group GmbH',
    spec: { length: 5.096, ref: 'M5 length used as a stand-in; width and height not checked' },
    axes: { up: '+y', nose: '+z' },
    remove: [/^Engine$/, /^Axles$/, /^License Plate$/, /^BodyHoodInterior/, /^BodyHoodUnder$/],
    nodeRoles: [
      [/^BodyTaillightsPanels$/, 'taillight'],
      [/^BodyTurnsignalsRear$/, 'taillight'],
      [/^BodyWindshieldWipers/, 'trim'],
      [/Gasket$/, 'trim'],
      [/^BodyDoor[LR]Handle01$/, 'chrome'],
      [/^Interior/, 'interior'],
      [/BrakePad$/, 'caliper'],
    ],
    roles: [
      [/^Paint/, 'paint'],
      [/^Glass$/, 'glass'],
      [/^Mirror$/, 'chrome'],
      [/^Headlight$/, 'headlight'],
      [/^(Brakelight|Signallight)$/, 'taillight'],
      [/^Tire/, 'tire'],
      [/^Rim/, 'rim'],
      [/^Disc$/, 'trim'],
      [/^Brake$/, 'caliper'],
      [/^(Interior|Floormat|Dashboard|Panel Sides|Hardware)/, 'interior'],
      [/^Mechanical$/, 'trim'],
    ],
    fallbackRole: 'trim',
    wheels: /^Wheel(Front|Rear)[LR]/,
    paint: { color: '#f2f2ee', metallic: 0.0, roughness: 0.3 },
    caliper: '#c8102e',
  },
};

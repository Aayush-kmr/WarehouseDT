// Per-car recipes for prep-car.mjs. One entry per model id in contracts/layout.json parking[].model,
// plus test entries that exercise the pipeline on free models.
//
// Fields
//   source      file under twin/cars/source/<id>/ (glb, gltf, fbx, obj, blend; non-glTF goes through Blender)
//   spec        official dimensions in meters, with the page they came from
//   axes        { up, nose } of the SOURCE file, e.g. { up: '+z', nose: '-y' }; output is Y up, nose +Z
//   remove      node-name regexes; matching subtrees are dropped (engines, LODs, props, plates)
//   removeMaterials  material-name regexes; matching primitives are dropped
//   roles       [regex, role] pairs tried in order against "<material name>" then node names
//               (first match wins; role 'drop' deletes). Roles are the 11 names in ROLE_NAMES.
//   nodeRoles   [regex, role] pairs tried against node names first (for sources that share one material)
//   fallbackRole  role for anything unmatched (omit to fail loudly and list what is unmatched)
//   wheels      regex for wheel parts (rim, tire, disc). Parts are grouped by quadrant into
//               wheel_fl/fr/rl/rr after orientation. Calipers must NOT match (they do not spin).
//   mirrors     regex for mirror nodes, so width can be measured without mirrors like the spec
//   paint       { color: '#rrggbb', metallic, roughness }
//   caliper     '#rrggbb'
//   badges      'keep' | 'blank' | 'remove' (follow the license)
//   budget      max triangles (default 150000)

export const ROLE_NAMES = [
  'paint', 'glass', 'chrome', 'trim', 'tire', 'rim', 'caliper', 'headlight', 'taillight', 'interior', 'badge',
];

export const CARS = {
  // --- Real cars ----------------------------------------------------------------------------------
  // Picked 2026-11-28: the #1 pick for each car. Colors from Aayush the same day; licenses are not a
  // concern (private app).
  // source: null = auto-detect the model file (or Sketchfab zip) in source/<id>/.
  // Roles, wheels and axes get filled in from `npm run inspect` once each file is downloaded.
  // paint.color 'source' or no caliper keeps the source model's color (supported, unused now).
  bmw_m5: {
    model: { title: '2025 BMW M5 Sedan', author: 'ddiaz-design', url: 'https://sketchfab.com/3d-models/4ab34c43bada482b8e467be97ebaeba3', license: 'CC BY-NC-SA 4.0 (labeled; based on a CSR2 game model)', price: 'free' },
    source: null,
    spec: { length: 5.096, width: 1.970, height: 1.510, ref: 'BMW Group, The all-new BMW M5: Specifications, 06/2024' },
    paint: { color: '#7d8287', metallic: 0.6, roughness: 0.3 }, // grey (Brooklyn Grey metallic look)
    caliper: '#c8102e', // red
  },
  bmw_x5: {
    model: { title: '2024 Bmw X5 xDrive40i', author: 'ddiaz-design', url: 'https://sketchfab.com/3d-models/b453ba441ff04f9290955d09c3d46b9f', license: 'CC BY-NC-SA 4.0 (labeled; based on a Racing Master game model)', price: 'free' },
    source: null,
    spec: { length: 4.935, width: 2.004, height: 1.765, ref: 'BMW Group, The new BMW X5: Specifications, 02/2023' },
    paint: { color: '#f2f2ee', metallic: 0.0, roughness: 0.3 }, // Alpine White (solid)
    caliper: '#1f4aa8', // blue (M Sport brake blue)
  },
  porsche_taycan: {
    model: { title: '2025 Porsche Taycan Turbo S', author: 'HKV Studios', url: 'https://www.renderhub.com/hkv-studios/2025-porsche-taycan-turbo-s', license: 'RenderHub Extended Use (IP Restricted), Editorial', price: '$149 (sale price varies)' },
    source: null,
    spec: { length: 4.962, width: 1.966, height: 1.378, ref: 'Porsche newsroom, Taycan Turbo S technical data (2025 facelift)' },
    paint: { color: '#9dbdd6', metallic: 0.5, roughness: 0.3 }, // pastel blue (Frozen Blue metallic look)
    caliper: '#1b2a4a', // navy
  },
  lamborghini_revuelto: {
    model: { title: 'Lamborghini Revuelto', author: 'Anatolian Studios', url: 'https://sketchfab.com/3d-models/099b60042519463ead19ce054d479724', license: 'CC BY 4.0', price: 'free' },
    source: null,
    spec: { length: 4.947, width: 2.033, height: 1.160, ref: 'Top Gear / CarExpert (no official page found)' },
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
    mirrors: /Mirror/,
    paint: { color: '#f2f2ee', metallic: 0.0, roughness: 0.3 },
    caliper: '#c8102e',
  },
};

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
  // --- Real cars: filled in once Aayush picks the source models ---------------------------------
  bmw_m5: {
    source: null, // set after purchase, e.g. 'bmw_m5.glb'
    spec: { length: 5.096, width: 1.970, height: 1.510, ref: 'see README' },
    paint: { color: '#f2f2ee', metallic: 0.0, roughness: 0.3 }, // Alpine White (solid)
    caliper: '#c8102e',
  },
  bmw_x5: {
    source: null,
    spec: { length: 4.935, width: 2.004, height: 1.765, ref: 'see README' },
    paint: { color: '#20252b', metallic: 0.6, roughness: 0.3 }, // placeholder until Aayush picks
    caliper: '#3a3d42',
  },
  porsche_taycan: {
    source: null,
    spec: { length: 4.963, width: 1.966, height: 1.379, ref: 'see README' },
    paint: { color: '#8a8f94', metallic: 0.6, roughness: 0.3 }, // placeholder
    caliper: '#3a3d42',
  },
  lamborghini_revuelto: {
    source: null,
    spec: { length: 4.947, width: 2.033, height: 1.160, ref: 'see README' },
    paint: { color: '#3d8f3a', metallic: 0.6, roughness: 0.3 }, // placeholder
    caliper: '#1c1c1c',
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

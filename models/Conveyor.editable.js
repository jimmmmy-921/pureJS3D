(function () {
  window.Elements = window.Elements || {};
  window.Elements["createConveyor"] = function (p) {
    p = p || {};
    const THREE = window.THREE;
    const length = (p["length"]?.value ?? p["length"] ?? 8);
    const color = (p["color"]?.value ?? p["color"] ?? "#2244ce");
    const group = new THREE.Group();
    group.name = 'Conveyor';

    const belt = new THREE.Mesh(
      new THREE.BoxGeometry(1, 0.15, length),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.9 })
    );
    belt.position.y = 0.85;
    group.add(belt);

    const frameMaterial = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
    const railGeometry = new THREE.BoxGeometry(0.1, 0.2, length + 0.2);
    for (const x of [-0.55, 0.55]) {
      const rail = new THREE.Mesh(railGeometry, frameMaterial);
      rail.position.set(x, 0.85, 0);
      group.add(rail);
    }

    const supports = new THREE.Group();
    supports.name = 'Supports';
    const legGeometry = new THREE.BoxGeometry(0.12, 0.8, 0.12);
    for (const x of [-0.45, 0.45]) {
      for (const z of [-length / 2 + 0.25, length / 2 - 0.25]) {
        const leg = new THREE.Mesh(legGeometry, frameMaterial);
        leg.position.set(x, 0.4, z);
        supports.add(leg);
      }
    }
    group.add(supports);
    return group;
  
  };
  window.Elements["conveyorParams"] = Object.fromEntries([
    ["length", { ...JSON.parse("{\"type\":\"number\",\"value\":8,\"label\":\"传送带长度\",\"min\":0.5,\"step\":0.1}"), value: 8 }],
    ["color", { ...JSON.parse("{\"type\":\"color\",\"value\":\"#2244ce\",\"label\":\"支架颜色\"}"), value: "#2244ce" }]
  ]);
  window.Elements["conveyorTemplate"] = "\n    const THREE = window.THREE;\n    const length = {{length}};\n    const color = {{color}};\n    const group = new THREE.Group();\n    group.name = 'Conveyor';\n\n    const belt = new THREE.Mesh(\n      new THREE.BoxGeometry(1, 0.15, length),\n      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.9 })\n    );\n    belt.position.y = 0.85;\n    group.add(belt);\n\n    const frameMaterial = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });\n    const railGeometry = new THREE.BoxGeometry(0.1, 0.2, length + 0.2);\n    for (const x of [-0.55, 0.55]) {\n      const rail = new THREE.Mesh(railGeometry, frameMaterial);\n      rail.position.set(x, 0.85, 0);\n      group.add(rail);\n    }\n\n    const supports = new THREE.Group();\n    supports.name = 'Supports';\n    const legGeometry = new THREE.BoxGeometry(0.12, 0.8, 0.12);\n    for (const x of [-0.45, 0.45]) {\n      for (const z of [-length / 2 + 0.25, length / 2 - 0.25]) {\n        const leg = new THREE.Mesh(legGeometry, frameMaterial);\n        leg.position.set(x, 0.4, z);\n        supports.add(leg);\n      }\n    }\n    group.add(supports);\n    return group;\n  ";
})();

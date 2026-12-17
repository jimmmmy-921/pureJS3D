(function () {
  window.Models = window.Models || {};

  const defaults = {
    length: { type: 'number', value: 2.4, label: '传送带长度', min: 0.5, step: 0.1 },
    color: { type: 'color', value: '#f59e0b', label: '支架颜色' }
  };
  window.Models.conveyorParams = defaults;

  const template = `
    const THREE = window.THREE;
    const length = {{length}};
    const color = {{color}};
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
  `;
  window.Models.conveyorTemplate = template;
  const build = new Function('p', template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    const property = JSON.stringify(key);
    return `(p[${property}]?.value ?? p[${property}] ?? ${JSON.stringify(defaults[key].value)})`;
  }));
  window.Models.createConveyor = function (params = {}) {
    return build(params || {});
  };
})();

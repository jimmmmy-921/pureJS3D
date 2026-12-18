(function () {
  window.Models = window.Models || {};

  const defaults = {
    size: { type: 'number', value: 1.6, label: '方块大小', min: 0.1, step: 0.1 },
    color: { type: 'color', value: '#3b82f6', label: '方块颜色' }
  };
  window.Models.exampleParams = defaults;

  const template = `
    const THREE = window.THREE;
    const size = {{size}};
    const color = {{color}};
    const group = new THREE.Group();
    group.name = 'Example';

    const body = new THREE.Mesh(
      new THREE.BoxGeometry(size, size, size),
      new THREE.MeshStandardMaterial({ color, roughness: 0.45 })
    );
    body.position.y = 0.6 + size / 2;
    body.rotation.y = Math.PI / 6;
    body.userData.pureJS3DPartId = 'body';
    body.userData.pureJS3DParameterBindings = {
      'position.y': ['size'],
      'geometry.width': ['size'],
      'geometry.height': ['size'],
      'geometry.depth': ['size'],
      'material.color': ['color']
    };
    group.add(body);

    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(1.4, 1.4, 0.3, 48),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.7 })
    );
    base.position.y = 0.15;
    base.userData.pureJS3DPartId = 'base';
    base.userData.pureJS3DParameterBindings = {};
    group.add(base);

    return group;
  `;
  window.Models.exampleTemplate = template;
  const build = new Function('p', template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    const property = JSON.stringify(key);
    return `(p[${property}]?.value ?? p[${property}] ?? ${JSON.stringify(defaults[key].value)})`;
  }));
  window.Models.createExample = function (params = {}) {
    return build(params || {});
  };
})();

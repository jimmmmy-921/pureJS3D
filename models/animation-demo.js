(function () {
  window.Models = window.Models || {};

  const template = `
    const THREE = window.THREE;
    const group = new THREE.Group();
    group.name = 'AnimationDemo';

    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(1.2, 1.4, 0.3, 32),
      new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.65 })
    );
    base.position.y = 0.15;
    group.add(base);

    const column = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.23, 1.6, 24),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8 })
    );
    column.position.y = 1.1;
    group.add(column);

    const rotor = new THREE.Group();
    rotor.name = 'Rotor';
    rotor.position.y = 1.95;
    group.add(rotor);
    const beam = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 0.28, 0.32),
      new THREE.MeshStandardMaterial({ color: 0x3b82f6 })
    );
    rotor.add(beam);

    for (const [name, x, color] of [['ArmA', -1.35, 0xf59e0b], ['ArmB', 1.35, 0x22c55e]]) {
      const pivot = new THREE.Group();
      pivot.name = name;
      pivot.position.x = x;
      rotor.add(pivot);
      const arm = new THREE.Mesh(
        new THREE.BoxGeometry(0.22, 1.25, 0.22),
        new THREE.MeshStandardMaterial({ color })
      );
      arm.position.y = -0.625;
      pivot.add(arm);
    }
    return group;
  `;
  window.Models.animationDemoParams = {};
  window.Models.animationDemoTemplate = template;
  const build = new Function('p', template);

  window.Models.createAnimationDemo = function (params = {}) {
    const group = build(params);
    group.userData.pureJS3DAnimations = [
      {
        name: '参数化旋转与摆动',
        type: 'parametric',
        targets: { rotor: ['Rotor'], armA: ['Rotor', 'ArmA'], armB: ['Rotor', 'ArmB'] },
        params: {
          speed: { type: 'number', value: 45, label: '转动速度（度/秒）', min: -360, max: 360, step: 1 },
          amplitude: { type: 'number', value: 35, label: '摆动幅度（度）', min: 0, max: 90, step: 1 },
          freq: { type: 'number', value: 2, label: '摆动频率（弧度/秒）', min: 0, max: 20, step: 0.1 },
          phase: { type: 'number', value: 0, label: '相位偏移（弧度）', step: 0.1 },
          enabled: { type: 'boolean', value: true, label: '启用' }
        },
        source: `
          if (!p.enabled) return;
          const angle = Math.sin(elapsed * p.freq + p.phase) * p.amplitude;
          return {
            rotor: { rotation: [0, elapsed * p.speed, 0] },
            armA: { rotation: [0, 0, angle] },
            armB: { rotation: [0, 0, -angle] }
          };
        `
      },
      {
        name: '关键帧移动',
        keyframes: [
          { time: 0, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
          { time: 2, position: [2, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }
        ]
      }
    ];
    return group;
  };
})();

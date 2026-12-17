(function () {
  'use strict';

  window.Models = window.Models || {};

  const template = `
    const THREE = window.THREE;
    const group = new THREE.Group();
    group.name = 'hero-model';

    function addPart(parent, geometry, color, position = [0, 0, 0], rotation = [0, 0, 0], roughness = 0.72) {
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({ color, roughness })
      );
      mesh.position.set(...position);
      mesh.rotation.set(...rotation);
      parent.add(mesh);
      return mesh;
    }

    function addProfile(parent, points, depth, color, position) {
      const shape = new THREE.Shape();
      shape.moveTo(points[0][0], points[0][1]);
      for (let i = 1; i < points.length; i += 1) {
        shape.lineTo(points[i][0], points[i][1]);
      }
      shape.closePath();
      const geometry = new THREE.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: false
      });
      return addPart(parent, geometry, color, position);
    }

    function addJoint(parent, name, position) {
      const joint = new THREE.Group();
      joint.name = name;
      joint.position.set(...position);
      parent.add(joint);
      return joint;
    }

    function addLegs(parent, color) {
      const legs = new THREE.Group();
      legs.name = 'legs';
      parent.add(legs);
      for (const x of [-0.15, 0.15]) {
        addPart(legs, new THREE.CylinderGeometry(0.1, 0.12, 0.68, 8), color, [x, 0.34, 0]);
        addPart(legs, new THREE.BoxGeometry(0.22, 0.14, 0.32), '#343b38', [x, 0.07, 0.06]);
      }
    }

    function addTorso(parent) {
      const torso = new THREE.Group();
      torso.name = 'torso';
      torso.position.y = 0.62;
      parent.add(torso);
      addPart(torso, new THREE.CylinderGeometry(0.21, 0.27, 0.7, 8), '#3e7772', [0, 0.35, 0]);
      return torso;
    }

    function addArms(parent, color, armLength) {
      function createArm(side) {
        const arm = new THREE.Group();
        arm.name = side > 0 ? 'rightArm' : 'leftArm';
        arm.position.set(side * 0.27, 0.58, 0);
        parent.add(arm);

        addPart(arm, new THREE.CylinderGeometry(0.1, 0.11, armLength + 0.08, 8), color, [side * 0.04, -0.13, 0], [0, 0, side * -0.28]);
        addPart(arm, new THREE.SphereGeometry(0.1, 8, 6), color, [side * 0.08, -0.29, 0]);
        addPart(arm, new THREE.CylinderGeometry(0.08, 0.1, armLength + 0.03, 8), color, [side * 0.11, -0.42, 0], [0, 0, side * -0.12]);

        const hand = addJoint(arm, 'hand', [side * 0.14, -0.57, 0]);
        addPart(hand, new THREE.IcosahedronGeometry(0.075, 1), '#d8c29a');
        return { hand };
      }

      return {
        left: createArm(-1),
        right: createArm(1)
      };
    }

    addLegs(group, '#414a46');
    const torso = addTorso(group);
    const arms = addArms(torso, '#3e7772', 0.27);
    const head = addJoint(torso, 'head', [0, 0.7, 0]);
    addProfile(torso, [[-0.2, 0.34], [-0.23, 0.58], [-0.13, 0.68], [0.13, 0.68], [0.23, 0.58], [0.2, 0.34]], 0.3, '#3e7772', [0, 0, 0]);
    addProfile(torso, [[-0.18, 0.61], [0.18, 0.61], [0.32, 0.14], [0, 0.19], [-0.32, 0.14]], 0.06, '#975d43', [0, 0, -0.18]);
    addPart(head, new THREE.IcosahedronGeometry(0.19, 0), '#d8c29a', [0, 0.18, 0]);
    addPart(head, new THREE.CylinderGeometry(0.22, 0.18, 0.08, 6), '#d8b25e', [0, 0.34, 0], [0, 0, 0], 0.65);
    addPart(head, new THREE.ConeGeometry(0.055, 0.16, 5), '#e3ca78', [0, 0.46, 0], [0, 0, 0], 0.65);
    addPart(arms.right.hand, new THREE.CylinderGeometry(0.028, 0.028, 0.36, 5), '#d8b25e', [0.31, 0.51, 0.02], [0, 0, -0.16], 0.56);
    addPart(arms.right.hand, new THREE.IcosahedronGeometry(0.08, 0), '#e2c47c', [0.37, 0.73, 0.02], [0, 0, 0], 0.55);
    return group;
  `;
  window.Models.heroTemplate = template;

  const build = new Function(template);
  window.Models.createHero = function (params = {}) {
    return build();
  };
})();

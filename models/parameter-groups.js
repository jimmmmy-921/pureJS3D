(function () {
  window.Models = window.Models || {};

  const model = {
    object: {
      uuid: 'outer',
      type: 'Group',
      name: '外层组',
      userData: {
        pureJS3DGroup: 1,
        pureJS3DParameters: {
          id: 'outer',
          params: { width: { type: 'number', label: '外层间距', value: 2, min: 0, step: 0.1 } }
        }
      },
      children: [
        {
          uuid: 'box',
          type: 'Mesh',
          name: '方块',
          geometry: 'box-geometry',
          material: 'box-material',
          userData: {
            pureJS3DShape: 1,
            pureJS3DExpressions: { 'position.x': '-groups.outer.width / 2' }
          }
        },
        {
          uuid: 'inner',
          type: 'Group',
          name: '内层组',
          userData: {
            pureJS3DGroup: 1,
            pureJS3DParameters: {
              id: 'inner',
              params: { offset: { type: 'number', label: '内层偏移', value: 0.5, step: 0.1 } }
            }
          },
          children: [
            {
              uuid: 'sphere',
              type: 'Mesh',
              name: '球体',
              geometry: 'sphere-geometry',
              material: 'sphere-material',
              userData: {
                pureJS3DShape: 1,
                pureJS3DExpressions: { 'position.x': 'groups.outer.width / 2 + groups.inner.offset' }
              }
            }
          ]
        }
      ]
    },
    geometries: [
      { uuid: 'box-geometry', type: 'BoxGeometry', width: 1, height: 1, depth: 1 },
      { uuid: 'sphere-geometry', type: 'SphereGeometry', radius: 0.5, widthSegments: 24, heightSegments: 16 }
    ],
    materials: [
      { uuid: 'box-material', type: 'MeshStandardMaterial', color: 0x3b82f6 },
      { uuid: 'sphere-material', type: 'MeshStandardMaterial', color: 0xf97316 }
    ]
  };

  window.Models.createParameterGroups = function (params = {}) {
    const THREE = window.THREE;
    const object = new THREE.ObjectLoader().parse(JSON.parse(JSON.stringify(model)));
    const renewed = new Set();
    const renew = (resource) => {
      if (!resource || renewed.has(resource)) return;
      renewed.add(resource);
      resource.uuid = THREE.MathUtils.generateUUID();
    };
    object.traverse((child) => {
      renew(child);
      renew(child.geometry);
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      materials.forEach(renew);
    });
    if (params.texture !== undefined) {
      if (!window.PureJS3DGroups?.setTexture) throw new Error('传入贴图需要加载 group-runtime.js。');
      window.PureJS3DGroups.setTexture(object, params.texture);
    }
    return object;
  };
})();

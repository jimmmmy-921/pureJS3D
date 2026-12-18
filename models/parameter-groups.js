{
  const model = {
    functions: {},
    materials: [
      { uuid: 'box-material', type: 'MeshStandardMaterial', color: 0x3b82f6 },
      { uuid: 'sphere-material', type: 'MeshStandardMaterial', color: 0xf97316 }
    ],
    geometries: [],
    object: {
      uuid: 'outer',
      type: 'Group',
      name: '外层组',
      userData: {
        pureJS3DGroup: 1,
        pureJS3DParameters: {
          id: 'outer',
          params: {
            width: { type: 'number', label: '外层间距', value: 2, min: 0, step: 0.1 },
            size: { type: 'number', label: '尺寸', value: 1, min: 0.1, step: 0.1 }
          }
        }
      },
      children: [
        {
          uuid: 'box',
          type: 'Mesh',
          name: '方块',
          geometry: {
            type: 'BoxGeometry', width: 1, height: 1, depth: 1,
            bindings: { width: 'groups.outer.size' }
          },
          material: 'box-material',
          userData: {
            pureJS3DShape: 1,
            pureJS3DExpressions: {
              'position.x': '-groups.outer.width / 2'
            }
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
              geometry: {
                type: 'SphereGeometry', radius: 0.5, widthSegments: 24, heightSegments: 16,
                bindings: { radius: 'groups.outer.size / 2' }
              },
              material: 'sphere-material',
              userData: {
                pureJS3DShape: 1,
                pureJS3DExpressions: {
                  'position.x': 'groups.outer.width / 2 + groups.inner.offset'
                }
              }
            }
          ]
        }
      ]
    }
  };

  window.Models ??= {};
  window.Models.createParameterGroups = (params) =>
    window.PureJS3DGroups.createModel(model, params);
}

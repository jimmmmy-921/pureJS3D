{
  const model = {
    functions: {
      fillBackground: (ctx, width, height, p) => {
        ctx.fillStyle = p.background;
        ctx.fillRect(0, 0, width, height);
      },
      drawGrid: (ctx, width, height, p) => {
        fillBackground(ctx, width, height, p);
        ctx.fillStyle = p.line;
        for (let i = 0; i < width; i += 32) {
          ctx.fillRect(i, 0, 2, height);
          ctx.fillRect(0, i, width, 2);
        }
      },
      drawLabel: (ctx, width, height, p) => {
        fillBackground(ctx, width, height, p);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 76px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(p.title, width / 2, height / 2, width - 32);
      }
    },
    materials: [
      {
        uuid: 'paint', type: 'MeshStandardMaterial',
        bindings: { roughness: 'groups.panel.roughness' }
      },
      {
        uuid: 'grid', type: 'MeshStandardMaterial',
        map: {
          type: 'canvas', name: 'grid', width: 256, height: 256,
          params: { background: '#143047', line: '#24506b' },
          draw: 'drawGrid'
        }
      },
      {
        uuid: 'label', type: 'MeshStandardMaterial',
        map: {
          type: 'canvas', name: 'label', width: 512, height: 256,
          params: { background: '#167354' },
          bindings: { title: 'groups.device.title' },
          draw: 'drawLabel'
        }
      }
    ],
    geometries: [],
    object: {
      uuid: 'device',
      type: 'Group',
      name: '程序化纹理示例',
      material: 'grid',
      userData: {
        pureJS3DGroup: 1,
        pureJS3DParameters: {
          id: 'device',
          params: {
            title: { type: 'string', label: '铭牌文字', value: '设备 A01' }
          }
        }
      },
      children: [{
        uuid: 'panel', type: 'Mesh', name: '铭牌面板',
        geometry: { type: 'BoxGeometry', width: 4, height: 2, depth: 1 },
        material: ['paint', 'paint', 'paint', 'paint', 'label', 'paint'],
        userData: {
          pureJS3DShape: 1,
          pureJS3DParameters: {
            id: 'panel',
            params: {
              roughness: { type: 'number', label: '面板粗糙度', value: 0.6, min: 0, max: 1, step: 0.1 }
            }
          }
        }
      }]
    }
  };

  window.Models ??= {};
  window.Models.createDevice = (params) =>
    window.PureJS3DGroups.createModel(model, params);
}

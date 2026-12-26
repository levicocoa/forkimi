import * as THREE from 'three';

// Four edges in reading order, with three independent samples along each edge.
export function createSpill() {
  const zones = Array.from({ length: 12 }, () => new THREE.Color(0));
  const targets = zones.map(() => new THREE.Color(0));
  const weights = new Float32Array(12);
  const pixel = new THREE.Color();
  const strength = { value: 0 };

  function sample(data: Uint8ClampedArray, size: number, step: number) {
    weights.fill(0);
    targets.forEach(c => c.setScalar(0));
    // Weight the two outer rows/columns, skipping symmetric encoded black bars.
    const dark = (line: number, vertical: boolean) => {
      for (let j = 0; j < size; j++) {
        const i = 4 * (vertical ? j * size + line : line * size + j);
        if (Math.max(data[i], data[i+1], data[i+2]) > 12) return false;
      }
      return true;
    };
    let x0 = 0, y0 = 0;
    while (x0 < size / 4 && dark(x0, true) && dark(size-1-x0, true)) x0++;
    while (y0 < size / 4 && dark(y0, false) && dark(size-1-y0, false)) y0++;
    const width = size - 2*x0, height = size - 2*y0;
    const add = (index: number, depth: number) => {
      const weight = depth === 0 ? 2 : 1;
      const c = targets[index];
      c.r += pixel.r * weight;
      c.g += pixel.g * weight;
      c.b += pixel.b * weight;
      weights[index] += weight;
    };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = 4 * ((y+y0)*size + x+x0);
      pixel.setRGB(data[i]/255, data[i+1]/255, data[i+2]/255, THREE.SRGBColorSpace);
      const col = Math.floor(3*x/width), row = Math.floor(3*y/height);
      if (x < 2) add(row, x);
      if (x >= width-2) add(3+row, width-1-x);
      if (y < 2) add(6+col, y);
      if (y >= height-2) add(9+col, height-1-y);
    }
    zones.forEach((c, i) => c.lerp(targets[i].multiplyScalar(1/weights[i]), step));
  }

  // Inject reflected light into the real surfaces, before tone mapping. Keeping the
  // same program when toggling Ambilight avoids shader rebuilds and extra lamps.
  function bind(material: THREE.MeshStandardMaterial) {
    material.onBeforeCompile = shader => {
      shader.uniforms.edgeLight = { value: zones };
      shader.uniforms.edgeGain = strength;
      shader.vertexShader = 'varying vec3 hallPosition;\n' + shader.vertexShader.replace('#include <project_vertex>',
        '#include <project_vertex>\nhallPosition = (modelMatrix * vec4(transformed, 1.)).xyz;');
      shader.fragmentShader =
        'varying vec3 hallPosition; uniform vec3 edgeLight[12]; uniform float edgeGain;\n' +
        'vec3 wash(vec3 a, vec3 b, vec3 c, float t) { return mix(mix(a,b,smoothstep(.1,.5,t)),c,smoothstep(.5,.9,t)); }\n' +
        shader.fragmentShader.replace('#include <opaque_fragment>', `
          vec3 p = hallPosition;
          float x = clamp((p.x+2.1)/23.4,0.,1.);
          float y = clamp((8.9-p.y)/15.,0.,1.);
          vec3 side = mix(wash(edgeLight[0],edgeLight[1],edgeLight[2],y),
                          wash(edgeLight[3],edgeLight[4],edgeLight[5],y),x);
          vec3 vertical = mix(wash(edgeLight[6],edgeLight[7],edgeLight[8],x),
                              wash(edgeLight[9],edgeLight[10],edgeLight[11],x),y);
          float wall = smoothstep(9.,12.,abs(p.x-9.6));
          float depth = max(p.z+19.,0.);
          vec3 bounce = mix(vertical,side,wall);
          outgoingLight += diffuseColor.rgb * bounce * edgeGain / (1.+.12*depth+.008*depth*depth);
          #include <opaque_fragment>
        `);
    };
  }
  return { sample, bind, zones, strength };
}

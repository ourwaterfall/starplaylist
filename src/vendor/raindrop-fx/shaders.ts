/**
 * Raindrops v3 shaders, ported from raindrop-fx by SardineFish (https://github.com/SardineFish/raindrop-fx,
 * src/shader/*.glsl, commit bae4081). MIT License, Copyright (c) 2021 SardineFish; see ./LICENSE.
 *
 * Ported: blur.glsl (4-tap down / up sample), raindrop-frag.glsl + droplet.glsl (the sprite, drawn
 * with the original "smoother" blend: RGB one-minus-dst / one-minus-src), erase.glsl (the eraser
 * smoothstep), bg-mist.glsl and compose.glsl (refraction through the drops, Lambert light with the
 * shadow offset, Blinn-Phong specular, mist over a blurrier background).
 * Changed: one instanced vertex shader for raindrops and droplets (the original used zogra's
 * instanced matrices), the background / mist / drops / protected lyrics are composited in one pass
 * at the output resolution, the mist comes from a texture made from the wipe grid, and the
 * background blur can sit between two blur levels.
 * Changed (Dec 2026, Cadence "water on glass"): the drops refract the FINISHED frame (lyrics and
 * watermark included) instead of the blurred background; on clear glass (u_clear) the frame outside
 * the drops is left untouched (no blur / mist); the diffuse shading, a dark rim, a specular
 * highlight and a soft drop shadow are scaled by lensVis (a drop over a flat colour bends nothing,
 * so it almost disappears there); the protected-lyrics mix can apply between the drops only.
 */

/** Fullscreen triangle strip. */
export const FX_VS_QUAD = `#version 300 es
layout(location = 0) in vec2 a_pos;
out vec2 vUV;
void main() { vUV = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }`;

/** blur.glsl: 4 taps at +-uSampleOffset texels (used for every down and up sample step). */
export const FX_FS_BLUR = `#version 300 es
precision mediump float;
in vec2 vUV;
uniform sampler2D uMainTex;
uniform vec4 uTexSize; // (w, h, 1/w, 1/h) of the input
uniform float uSampleOffset;
out vec4 fragColor;
void main() {
  vec2 delta = vec2(-uSampleOffset, uSampleOffset);
  vec4 color =
      texture(uMainTex, clamp(vUV.xy + uTexSize.zw * delta.xx, vec2(0), vec2(1)))
    + texture(uMainTex, clamp(vUV.xy + uTexSize.zw * delta.yx, vec2(0), vec2(1)))
    + texture(uMainTex, clamp(vUV.xy + uTexSize.zw * delta.yy, vec2(0), vec2(1)))
    + texture(uMainTex, clamp(vUV.xy + uTexSize.zw * delta.xy, vec2(0), vec2(1)));
  color /= vec4(4.0);
  fragColor = color.rgba;
}`;

/**
 * Instanced sprite (raindrop-vert.glsl / droplet-vert.glsl): i_rect = centre (virtual px, y down)
 * and the quad's full width / height; i_ab = (alpha multiplier, size / 100).
 */
export const FX_VS_SPRITE = `#version 300 es
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 i_rect;
layout(location = 2) in vec2 i_ab;
uniform vec2 u_virt;
out vec2 vUV;
out vec2 vAB;
void main() {
  vec2 p = vec2(i_rect.x + a_corner.x * 0.5 * i_rect.z, i_rect.y - a_corner.y * 0.5 * i_rect.w);
  gl_Position = vec4(p.x / u_virt.x * 2.0 - 1.0, 1.0 - p.y / u_virt.y * 2.0, 0.0, 1.0);
  vUV = a_corner * 0.5 + 0.5;
  vAB = i_ab;
}`;

/** raindrop-frag.glsl (u_mode 0) and droplet.glsl (u_mode 1). */
export const FX_FS_SPRITE = `#version 300 es
precision mediump float;
in vec2 vUV;
in vec2 vAB;
uniform sampler2D uMainTex;
uniform int u_mode;
out vec4 fragColor;
void main() {
  vec4 color = texture(uMainTex, vUV.xy).rgba;
  color.a *= vAB.x;
  if (u_mode == 0) {
    fragColor = vec4(color.rg * color.a, vAB.y * color.a, color.a);
  } else {
    color.rgb *= color.a;
    fragColor = vec4(color.rg, vAB.y * color.a, color.a);
  }
}`;

/** compose.glsl + bg-mist.glsl + erase.glsl, with the protected-lyrics mix. */
export const FX_FS_COMPOSE = `#version 300 es
precision highp float;
uniform vec2 u_out;
uniform sampler2D uRaindropTex;
uniform sampler2D uDropletTex;
uniform sampler2D uMistTex;
uniform sampler2D u_blurA, u_blurB, u_mistA, u_mistB; // background blur levels (mixed by t)
uniform float u_blurT, u_mistT;
uniform sampler2D u_full, u_bg;                        // the finished frame / the frame without lyrics
uniform int u_protect;
uniform vec2 uSmoothRaindrop;
uniform vec2 uRefractParams; // (refractBase, refractScale)
uniform vec4 uLightPos;
uniform vec4 uDiffuseColor;  // (rgb, shadowOffset)
uniform vec4 uSpecularParams;
uniform vec2 uEraserSmooth;
uniform vec4 uMistColor;
uniform float u_mistAmount;
const float V3_LENS = 4.5;   // clear glass: offset at the rim, in drop radii (the sprite normal is shallow)
uniform vec2 u_virt;         // virtual frame size (sprite sizes are virtual px)
out vec4 fragColor;

__PROTECT__

vec3 blurry(vec2 uv) { return mix(texture(u_blurA, uv).rgb, texture(u_blurB, uv).rgb, u_blurT); }
vec3 mistBg(vec2 uv) { return mix(texture(u_mistA, uv).rgb, texture(u_mistB, uv).rgb, u_mistT); }

void main() {
  vec2 p = vec2(gl_FragCoord.x, u_out.y - gl_FragCoord.y);
  vec2 vUV = vec2(p.x / u_out.x, 1.0 - p.y / u_out.y);

  vec4 raindrop = texture(uRaindropTex, vUV).rgba;
  vec4 droplet = texture(uDropletTex, vUV).rgba;
  // erase.glsl: droplets under a raindrop are wiped
  droplet *= 1.0 - smoothstep(uEraserSmooth.x, uEraserSmooth.y, raindrop.a);
  float mist = texture(uMistTex, vUV).r * u_mistAmount;

  vec3 direct = texture(u_full, vUV).rgb;
  vec4 compose = vec4(raindrop.rgb + droplet.rgb - vec3(2.0) * raindrop.rgb * droplet.rgb, max(droplet.a, raindrop.a));
  float mask = smoothstep(uSmoothRaindrop.x, uSmoothRaindrop.y, compose.a);

  // bg-mist.glsl over the blurry background (misted glass); clear glass: the frame as it is
  vec3 bg = direct;
  if (u_clear == 0) {
    bg = blurry(vUV);
    vec3 misted = mistBg(vUV) + uMistColor.rgb;
    bg = mix(bg, misted, clamp(mist * uMistColor.a, 0.0, 1.0));
  }
  // soft shadow just under a drop (light from the upper left), only where it lands on detail
  float above = texture(uRaindropTex, vUV + vec2(-1.5 / u_out.x, 5.0 / u_out.y)).a;
  if (above > 0.05) {
    float sv = lensVis(texture(u_full, vUV - vec2(0.0, 6.0 / u_out.y)).rgb, direct);
    bg *= 1.0 - u_shadow * 0.34 * smoothstep(0.3, 0.95, above) * (1.0 - mask) * sv;
  }

  // misted glass: raindrop-fx's wide lens (base + size, over a blurred background; droplets add no
  // size). Clear glass: each drop bends by its own radius (sprite size / 100 in b, virtual px), so it
  // shows, flipped, only what sits within about two radii of it, never text from far across the frame.
  float rdA = raindrop.a > 0.02 ? raindrop.b / raindrop.a : 0.0;
  float dlA = droplet.a > 0.02 ? droplet.b / droplet.a : 0.0;
  vec2 uv;
  float tiny = 1.0;
  if (u_clear == 1) {
    float rad = 50.0 * (raindrop.a > 0.5 ? rdA : max(rdA, dlA)); // radius, virtual px
    tiny = smoothstep(4.0, 16.0, rad);
    uv = vUV - (compose.xy - vec2(0.5)) * 2.0 * rad * V3_LENS * (uRefractParams.x + uRefractParams.y) * u_mag / u_virt;
  } else {
    uv = vUV + -(compose.xy - vec2(0.5)) * vec2(raindrop.b * uRefractParams.y + uRefractParams.x) * u_mag;
  }
  vec3 normal = normalize(vec3((compose.xy - vec2(0.5)) * vec2(2), 1.0));
  vec3 lightDir = uLightPos.xyz - uLightPos.w * vec3(vUV.xy, 0.0);
  vec3 viewDir = vec3(0, 0, 1);
  vec3 halfDir = normalize(lightDir + viewDir);
  float lambertian = clamp(dot(normalize(lightDir), normal), 0.0, 1.0);
  float blinnPhon = pow(max(dot(normal, halfDir), 0.0), uSpecularParams.a);
  // the lens shows the finished frame (lyrics, watermark, video), sharp like a real drop
  vec3 color = texture(u_full, clamp(uv, vec2(0.0), vec2(1.0))).rgb;
  float vis = lensVis(color, u_clear == 1 ? direct : bg) * mix(0.45, 1.0, tiny);
  // micro droplets on clear glass are softer, so they do not speckle the edges of the text
  if (u_clear == 1) mask *= mix(0.6, 1.0, tiny);
  float edge = 1.0 - normal.z;
  color += vec3((lambertian - uDiffuseColor.a) * uDiffuseColor.rgb) * vis;
  color *= 1.0 - u_rimD * 0.75 * edge * vis;
  color += vec3(blinnPhon) * (uSpecularParams.rgb + vec3(1.2 * u_hi)) * mix(vis, 1.0, 0.25 * u_flat);

  vec3 col = mix(bg, color, mask);
  float pm = protectMask(vUV);
  if (u_protect == 2) pm *= 1.0 - mask; // misted glass: lyrics sharp between the drops, bent inside them
  col = mix(col, direct, pm);
  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

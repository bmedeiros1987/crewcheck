// Build-time HTML and the PDF reader share these static, local paths.
// CCID is replaced with a unique prefix for each instance.
export const farClouds = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 110" preserveAspectRatio="none" class="cc-cloud-back">
    <defs>
      <linearGradient id="CCIDlight" x1="0" x2=".08" y1="0" y2="1">
        <stop stop-color="var(--cloud-edge)"/>
        <stop offset=".18" stop-color="var(--cloud-body)"/>
        <stop offset="1" stop-color="var(--cloud-fall)"/>
      </linearGradient>
      <radialGradient id="CCIDcrown" cx=".65" cy=".18" r=".73">
        <stop stop-color="var(--cloud-edge)" stop-opacity=".94"/>
        <stop offset=".45" stop-color="var(--cloud-body)" stop-opacity=".64"/>
        <stop offset="1" stop-color="var(--cloud-fall)" stop-opacity="0"/>
      </radialGradient>
      <filter id="CCIDedge" x="-5%" y="-15%" width="110%" height="125%" color-interpolation-filters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency=".047 .082" numOctaves="3" seed="15" result="grain"/>
        <feDisplacementMap in="SourceGraphic" in2="grain" scale="17" xChannelSelector="R" yChannelSelector="G"/>
      </filter>
    </defs>
    <g filter="url(#CCIDedge)">
      <path fill="url(#CCIDlight)" d="M0 32 Q21 35 44 27 Q66 23 85 33 T122 34 Q142 32 149 40 Q183 52 204 38 C220 37 223 30 237 31 Q264 15 284 27 T324 28 L360 22 V130 H0Z"/>
      <g fill="url(#CCIDcrown)">
        <ellipse cx="65" cy="59" rx="48" ry="25"/><ellipse cx="24" cy="54" rx="41" ry="29"/>
        <ellipse cx="130" cy="75" rx="40" ry="22"/><ellipse cx="117" cy="60" rx="18" ry="11"/>
        <ellipse cx="224" cy="60" rx="29" ry="12"/><ellipse cx="269" cy="61" rx="39" ry="29"/>
        <ellipse cx="301" cy="42" rx="23" ry="13"/><ellipse cx="332" cy="52" rx="30" ry="26"/>
        <ellipse cx="192" cy="91" rx="69" ry="19"/>
      </g>
    </g>
  </svg>`;
export const nearClouds = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 110" preserveAspectRatio="none" class="cc-cloud-front">
    <defs>
      <linearGradient id="CCIDlight" x1="0" x2=".08" y1="0" y2="1">
        <stop stop-color="var(--cloud-edge)"/>
        <stop offset=".18" stop-color="var(--cloud-body)"/>
        <stop offset="1" stop-color="var(--cloud-fall)"/>
      </linearGradient>
      <radialGradient id="CCIDcrown" cx=".65" cy=".18" r=".73">
        <stop stop-color="var(--cloud-edge)" stop-opacity=".94"/>
        <stop offset=".45" stop-color="var(--cloud-body)" stop-opacity=".64"/>
        <stop offset="1" stop-color="var(--cloud-fall)" stop-opacity="0"/>
      </radialGradient>
      <filter id="CCIDedge" x="-5%" y="-15%" width="110%" height="125%" color-interpolation-filters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency=".047 .082" numOctaves="3" seed="7" result="grain"/>
        <feDisplacementMap in="SourceGraphic" in2="grain" scale="26" xChannelSelector="R" yChannelSelector="G"/>
      </filter>
    </defs>
    <g filter="url(#CCIDedge)">
      <path fill="url(#CCIDlight)" d="M0 37 Q22 28 45 45 Q66 31 84 45 Q103 42 115 58 C151 43 177 84 206 62 Q236 45 245 47 Q274 31 295 42 Q319 24 360 29 V130 H0Z"/>
      <g fill="url(#CCIDcrown)">
        <ellipse cx="65" cy="59" rx="48" ry="25"/><ellipse cx="24" cy="54" rx="41" ry="29"/>
        <ellipse cx="130" cy="75" rx="40" ry="22"/><ellipse cx="117" cy="60" rx="18" ry="11"/>
        <ellipse cx="224" cy="60" rx="29" ry="12"/><ellipse cx="269" cy="61" rx="39" ry="29"/>
        <ellipse cx="301" cy="42" rx="23" ry="13"/><ellipse cx="332" cy="52" rx="30" ry="26"/>
        <ellipse cx="192" cy="91" rx="69" ry="19"/>
      </g>
    </g>
  </svg>`;

<template>
  <span class="brand">
    <svg viewBox="0 0 44 18" aria-hidden="true">
      <path class="line" d="M8 9h28" />
      <circle class="pass" cx="7" cy="9" r="5.5" />
      <path class="fail" d="M22 2.2l6.8 6.8-6.8 6.8L15.2 9z" />
      <circle class="here" cx="37" cy="9" r="4.5" />
    </svg>
    testdesk
  </span>
</template>

<style scoped>
.brand {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
  line-height: var(--font-line-height-tight);
}

svg { width: 44px; height: 18px; }
.line { stroke: var(--color-band-border); stroke-width: 4; }
.pass { fill: var(--color-band-pass); }
.fail { fill: var(--color-band-fail); }
.here { fill: var(--color-band-surface); stroke: var(--color-here); stroke-width: 3; }
</style>

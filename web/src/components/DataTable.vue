<script setup lang="ts" generic="T">
// A table on the line of the page: every row is a stop. Columns share one grid (subgrid), so they line up without
// fixed widths. The explicit roles keep it a table for screen readers although it is laid out as a grid.
import { computed } from "vue";
import { langOf } from "./lang.ts";

export interface DataTableColumn<Row = unknown> {
  key: string;
  label: string;
  align?: "left" | "right";
  narrow?: boolean;
  /** Left of the line, or on it; other columns sit to the right of the line, in order. */
  place?: "before" | "stop";
  /** The value says enough without its label when a row is stacked on a phone. */
  bare?: boolean;
  value?: (row: Row) => string;
}

const props = defineProps<{
  columns: DataTableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  caption?: string;
  /** The rows bring their own mark on the line (a checkbox, a station); otherwise each gets a dot. */
  ownStops?: boolean;
}>();

const beside = computed(() => props.columns.filter((c) => !c.place));
const tracks = computed(() => beside.value.map((c) => (c.narrow ? "max-content" : "minmax(0, 1fr)")).join(" "));

function gridColumn(col: DataTableColumn<T>): string | number {
  if (col.place === "before") return "var(--before-col, 1)";
  if (col.place === "stop") return 2;
  return `calc(var(--beside-start, 3) + ${beside.value.indexOf(col)})`;
}

function cellClass(col: DataTableColumn<T>): Record<string, boolean> {
  return {
    "is-title": col === beside.value[0],
    "is-right": col.align === "right",
    "is-before": col.place === "before",
    "is-stop": col.place === "stop",
    "is-bare": Boolean(col.bare),
  };
}
</script>

<template>
  <table class="data-table" :class="{ 'has-dots': !ownStops }" role="table" :style="{ '--tracks': tracks }">
    <caption v-if="caption" class="sr-only">{{ caption }}</caption>
    <thead role="rowgroup">
      <tr role="row">
        <th
          v-for="col in columns"
          :key="col.key"
          scope="col"
          role="columnheader"
          :class="cellClass(col)"
          :style="{ gridColumn: gridColumn(col) }"
        >
          <slot :name="`header-${col.key}`" :column="col">
            {{ col.label }}
          </slot>
        </th>
      </tr>
    </thead>
    <tbody role="rowgroup">
      <tr v-for="row in rows" :key="rowKey(row)" role="row" data-stop>
        <td
          v-for="col in columns"
          :key="col.key"
          role="cell"
          :data-label="col.label"
          :lang="langOf(col.value?.(row))"
          :class="cellClass(col)"
          :style="{ gridColumn: gridColumn(col) }"
        >
          <slot :name="`cell-${col.key}`" :row="row">
            {{ col.value ? col.value(row) : "" }}
          </slot>
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
.data-table {
  display: grid;
  grid-template-columns: calc(var(--spine) - var(--reach)) calc(2 * var(--reach)) var(--tracks);
  margin-left: calc(-1 * var(--hang)); /* back to the left edge of the page */
  text-align: left;
}

thead,
tbody,
tr {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
}

tr {
  position: relative;
  align-items: center;
}

th,
td {
  grid-row: 1;
  min-width: 0;
  padding: 0 var(--space-6) 0 0;
  overflow-wrap: anywhere;
}

th:last-child,
td:last-child {
  padding-right: 0;
}

th {
  padding-block: var(--space-1);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  white-space: nowrap;
}

tbody tr {
  min-height: 60px;
  padding-block: var(--space-2);
}

/* The rule starts beside the line, not on it */
tbody tr::after {
  content: "";
  position: absolute;
  right: 0;
  bottom: 0;
  left: var(--hang);
  border-bottom: 1px solid var(--color-rule);
}

.has-dots tbody tr::before {
  content: "";
  position: absolute;
  top: 50%;
  left: var(--spine);
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background-color: var(--color-surface);
  transform: translate(-50%, -50%);
}

.is-right {
  text-align: right;
}

.is-before {
  padding-right: 0;
  text-align: right;
}

.is-stop {
  display: grid;
  place-items: center;
  padding: 0;
}

/* On a phone a row is its first column as a title, with the rest in one wrapping line of "label value" under it */
@media (width < 768px) {
  .data-table,
  tbody {
    display: block;
  }

  /* The header only stays in sight for what can be used in it (select all) */
  thead:not(:has(.is-stop)),
  th:not(.is-stop) {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
  }

  thead,
  thead tr {
    display: block;
  }

  tbody tr {
    display: flex;
    flex-wrap: wrap;
    align-content: center;
    align-items: baseline;
    gap: var(--space-1) var(--space-5);
    min-height: 68px;
    padding: var(--space-3) 0 var(--space-3) var(--hang);
  }

  td {
    padding: 0;
    text-align: left;
  }

  td {
    order: 1;
  }

  td.is-title {
    order: 0;
    flex: 1 0 100%;
  }

  td:not(.is-title, .is-stop, .is-before, .is-bare)::before {
    content: attr(data-label) " ";
    color: var(--color-text-muted);
  }

  th.is-stop,
  td.is-stop {
    width: calc(2 * var(--reach));
  }

  td.is-stop {
    position: absolute;
    top: 50%;
    left: 0;
    transform: translateY(-50%);
  }
}
</style>

<style>
/* When the shell line turns to the left edge, there is no room left of the line for a "before" column */
@media (min-width: 768px) {
  .app-shell.is-turned .data-table:has(.is-before) {
    --before-col: 3;
    --beside-start: 4;
    grid-template-columns: calc(var(--spine) - var(--reach)) calc(2 * var(--reach)) max-content var(--tracks);
  }

  .app-shell.is-turned .data-table:has(.is-before) .is-before {
    padding-right: var(--space-6);
    text-align: left;
  }
}
</style>

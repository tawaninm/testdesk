<script setup lang="ts" generic="T">
export interface DataTableColumn<Row = unknown> {
  key: string;
  label: string;
  align?: "left" | "right";
  narrow?: boolean;
  value?: (row: Row) => string;
}

defineProps<{
  columns: DataTableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  caption?: string;
}>();
</script>

<template>
  <div class="data-table-wrap surface-card">
    <table class="data-table" role="table">
      <caption v-if="caption" class="sr-only">{{ caption }}</caption>
      <thead role="rowgroup">
        <tr role="row">
          <th
            v-for="col in columns"
            :key="col.key"
            scope="col"
            role="columnheader"
            :class="{ 'is-right': col.align === 'right', 'is-narrow': col.narrow }"
          >
            <slot :name="`header-${col.key}`" :column="col">
              {{ col.label }}
            </slot>
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        <tr v-for="row in rows" :key="rowKey(row)" role="row">
          <td
            v-for="col in columns"
            :key="col.key"
            role="cell"
            :data-label="col.label"
            :class="{ 'is-right': col.align === 'right', 'is-narrow': col.narrow }"
          >
            <span class="cell-value wrap-anywhere">
              <slot :name="`cell-${col.key}`" :row="row">
                {{ col.value ? col.value(row) : "" }}
              </slot>
            </span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.data-table-wrap {
  width: 100%;
  overflow: hidden;
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  font-size: var(--font-size-sm);
}

.data-table th,
.data-table td {
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--color-border);
  vertical-align: middle;
}

.data-table thead th {
  background-color: var(--color-surface-muted);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  white-space: nowrap;
}

.data-table tbody tr:last-child td {
  border-bottom: 0;
}

.data-table .is-right {
  text-align: right;
}

.data-table .is-narrow {
  width: 1%;
  white-space: nowrap;
}

.cell-value {
  display: inline-block;
  max-width: 100%;
  min-width: 0;
}

@media (width < 768px) {
  .data-table,
  .data-table tbody {
    display: block;
    width: 100%;
  }

  .data-table thead {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .data-table tbody tr {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-4);
    border-bottom: 1px solid var(--color-border);
  }

  .data-table tbody tr:last-child {
    border-bottom: 0;
  }

  .data-table tbody td {
    display: grid;
    grid-template-columns: minmax(0, auto) minmax(0, 1fr);
    gap: var(--space-1) var(--space-2);
    align-items: baseline;
    padding: 0;
    border-bottom: 0;
    text-align: left;
  }

  .data-table tbody td.is-right {
    text-align: left;
  }

  .data-table tbody td.is-narrow {
    width: auto;
    white-space: normal;
  }

  /* Block, so the label lines up with the first line of a long value */
  .cell-value {
    display: block;
  }

  .data-table tbody td::before {
    content: attr(data-label) ":";
    color: var(--color-text-muted);
    font-weight: var(--font-weight-semibold);
    font-size: var(--font-size-xs);
    white-space: nowrap;
  }

  .data-table tbody td[data-label=""]::before {
    content: none;
  }
}
</style>

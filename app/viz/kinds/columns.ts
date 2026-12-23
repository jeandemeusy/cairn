export type Column = { name: string; type: string };

export function index(columns: Column[], name: string | undefined): number {
  return name ? columns.findIndex((column) => column.name === name) : -1;
}

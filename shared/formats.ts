export const SCAD_EXTENSION = ".scad";

export function isScadFileName(name: string): boolean {
  return name.toLowerCase().endsWith(SCAD_EXTENSION) && name.length > SCAD_EXTENSION.length;
}

import type { RegionControlData, RegionControlKind } from '../providers/types';
import type { AnnotationSet } from './contract';
import { renderMarkup } from './markup/render';
import type { ImageDimensions } from './markup/svg';
import { buildMarkupNote } from './note';

type Compiler = {
  note: (annotations: AnnotationSet) => string;
  compile: (annotations: AnnotationSet, size: ImageDimensions, deadline?: number) => Promise<RegionControlData>;
};

const compilers: Record<RegionControlKind, Compiler> = {
  markup: {
    note: buildMarkupNote,
    compile: async (annotations, size, deadline) => ({ kind: 'markup', layer: await renderMarkup(annotations, size, deadline) }),
  },
};

export function composeAnnotationNote(annotations: AnnotationSet, kind: RegionControlKind) {
  return compilers[kind].note(annotations);
}

export function compileRegionControl(annotations: AnnotationSet, kind: RegionControlKind, size: ImageDimensions, deadline?: number) {
  return compilers[kind].compile(annotations, size, deadline);
}

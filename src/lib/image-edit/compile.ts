import type { ImageInputCapability, InputImage } from '../providers/types';
import type { AnnotationSet } from './contract';
import { renderMarkup } from './markup/render';
import type { ImageDimensions } from './markup/svg';
import { buildMarkupNote } from './note';

type RegionControlKind = NonNullable<ImageInputCapability['regionControl']>;
type RegionControlData = { kind: 'markup'; layer: InputImage };
type Compiler = {
  note: (annotations: AnnotationSet) => string;
  compile: (annotations: AnnotationSet, size: ImageDimensions) => Promise<RegionControlData>;
};

const compilers: Record<RegionControlKind, Compiler> = {
  markup: {
    note: buildMarkupNote,
    compile: async (annotations, size) => ({ kind: 'markup', layer: await renderMarkup(annotations, size) }),
  },
};

export function composeAnnotationNote(annotations: AnnotationSet, kind: RegionControlKind) {
  return compilers[kind].note(annotations);
}

export function compileRegionControl(annotations: AnnotationSet, kind: RegionControlKind, size: ImageDimensions) {
  return compilers[kind].compile(annotations, size);
}

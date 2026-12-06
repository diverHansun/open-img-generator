export type GenerationInput = {
  number: number;
  role: 'main' | 'reference';
  source: 'generated' | 'uploaded';
  id: string;
};

export type GenerationInputView = Omit<GenerationInput, 'id'> & {
  id: string | null;
  url: string | null;
  width: number | null;
  height: number | null;
  removed: boolean;
};

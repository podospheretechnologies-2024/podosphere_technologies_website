/**
 * Real-looking presenters: photos of people who do not exist, made with an open picture model
 * (Z-Image-Turbo, Apache-2.0). No real person's consent is needed, and every video says it is AI.
 */
export interface AiPhotoPresenter {
  id: string;
  name: string;
  description: string;
  /** 9:16, face to the camera, mouth shut. */
  photo: string;
}

export const AI_PHOTO_PRESENTERS = [
  {
    id: 'naina',
    name: 'Naina',
    description: 'Blue blazer, office',
    photo: '/ai-presenters/naina.jpg',
  },
  {
    id: 'arjun',
    name: 'Arjun',
    description: 'Grey blazer, office',
    photo: '/ai-presenters/arjun.jpg',
  },
] as const satisfies readonly AiPhotoPresenter[];

export function findPhotoPresenter(id: string): AiPhotoPresenter | undefined {
  return AI_PHOTO_PRESENTERS.find((presenter) => presenter.id === id);
}

/**
 * Drawn presenters, also for computers without a graphics card. They are drawings made for Podo Social, not pictures of anyone, so no
 * person's consent is needed to use them.
 */
export interface AiPresenter {
  id: string;
  name: string;
  description: string;
  kind: 'person' | 'robot';
  look: {
    skin: string;
    skinShade: string;
    hair: string;
    hairLight: string;
    hairStyle: 'long' | 'short' | 'bun' | 'none';
    beard: boolean;
    bindi: boolean;
    glasses: boolean;
    jacket: string;
    jacketShade: string;
    shirt: string;
    lips: string;
  };
}

export const AI_PRESENTERS = [
  {
    id: 'asha',
    name: 'Asha',
    description: 'Office look, long hair',
    kind: 'person',
    look: {
      skin: '#D99A6C',
      skinShade: '#BF7C50',
      hair: '#1D1413',
      hairLight: '#3A2723',
      hairStyle: 'long',
      beard: false,
      bindi: true,
      glasses: false,
      jacket: '#27348B',
      jacketShade: '#1B2566',
      shirt: '#F7F6F3',
      lips: '#B4483F',
    },
  },
  {
    id: 'kabir',
    name: 'Kabir',
    description: 'Office look, short beard',
    kind: 'person',
    look: {
      skin: '#C98A5C',
      skinShade: '#AA6C42',
      hair: '#17110F',
      hairLight: '#33241F',
      hairStyle: 'short',
      beard: true,
      bindi: false,
      glasses: false,
      jacket: '#2F3640',
      jacketShade: '#20252D',
      shirt: '#DDE6FF',
      lips: '#99503F',
    },
  },
  {
    id: 'meher',
    name: 'Meher',
    description: 'Glasses, hair in a bun',
    kind: 'person',
    look: {
      skin: '#E6B58C',
      skinShade: '#CC946A',
      hair: '#3B2118',
      hairLight: '#5E3829',
      hairStyle: 'bun',
      beard: false,
      bindi: false,
      glasses: true,
      jacket: '#0F766E',
      jacketShade: '#0B5751',
      shirt: '#FFF4E3',
      lips: '#C2554C',
    },
  },
  {
    id: 'bolt',
    name: 'Bolt',
    description: 'Friendly robot',
    kind: 'robot',
    look: {
      skin: '#F4F6FF',
      skinShade: '#C9D1F5',
      hair: '#2233FF',
      hairLight: '#6F7BFF',
      hairStyle: 'none',
      beard: false,
      bindi: false,
      glasses: false,
      jacket: '#E3E8FF',
      jacketShade: '#B9C3F2',
      shirt: '#2233FF',
      lips: '#6FF2FF',
    },
  },
] as const satisfies readonly AiPresenter[];

export type AiPresenterId = (typeof AI_PRESENTERS)[number]['id'];

export function findPresenter(id: string): AiPresenter | undefined {
  return AI_PRESENTERS.find((presenter) => presenter.id === id);
}

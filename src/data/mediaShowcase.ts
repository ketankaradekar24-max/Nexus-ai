import type { WorkspaceView } from '../types';

export interface ShowcaseMediaItem {
  id: string;
  title: string;
  category: string;
  videoUrl: string;
  lowResVideoUrl: string;
  posterUrl: string;
  aspect: '4:3' | '3:4';
  depth: number;
  floatDurationSec: number;
  floatDelaySec: number;
  rotateDeg: number;
}

export const SHOWCASE_MEDIA_ITEMS: ShowcaseMediaItem[] = [
  {
    id: 'architecture',
    title: 'Cantilevered Glass Pavilion',
    category: 'Futuristic Architecture',
    videoUrl: '/media/cards/architecture.mp4',
    lowResVideoUrl: '/media/cards/architecture_lq.mp4',
    posterUrl: '/media/cards/architecture_poster.jpg',
    aspect: '4:3',
    depth: 0.75,
    floatDurationSec: 11.5,
    floatDelaySec: 0,
    rotateDeg: -4,
  },
  {
    id: 'digital_art',
    title: 'Mineral Caustic Study',
    category: 'AI Digital Art',
    videoUrl: '/media/cards/digital_art.mp4',
    lowResVideoUrl: '/media/cards/digital_art_lq.mp4',
    posterUrl: '/media/cards/digital_art_poster.jpg',
    aspect: '3:4',
    depth: 0.55,
    floatDurationSec: 13.0,
    floatDelaySec: 0.8,
    rotateDeg: 3.5,
  },
  {
    id: '3d_objects',
    title: 'Geodesic Orbital Lattice',
    category: '3D Spatial Geometry',
    videoUrl: '/media/cards/3d_objects.mp4',
    lowResVideoUrl: '/media/cards/3d_objects_lq.mp4',
    posterUrl: '/media/cards/3d_objects_poster.jpg',
    aspect: '4:3',
    depth: 0.9,
    floatDurationSec: 10.2,
    floatDelaySec: 0.4,
    rotateDeg: -2.5,
  },
  {
    id: 'science_tech',
    title: 'Photonic Quantum Matrix',
    category: 'Science & Technology',
    videoUrl: '/media/cards/science_tech.mp4',
    lowResVideoUrl: '/media/cards/science_tech_lq.mp4',
    posterUrl: '/media/cards/science_tech_poster.jpg',
    aspect: '4:3',
    depth: 0.65,
    floatDurationSec: 12.4,
    floatDelaySec: 1.2,
    rotateDeg: 3,
  },
  {
    id: 'nature_landscape',
    title: 'Nordic Glacial Delta',
    category: 'Nature & Landscapes',
    videoUrl: '/media/cards/nature_landscape.mp4',
    lowResVideoUrl: '/media/cards/nature_landscape_lq.mp4',
    posterUrl: '/media/cards/nature_landscape_poster.jpg',
    aspect: '3:4',
    depth: 0.5,
    floatDurationSec: 14.0,
    floatDelaySec: 0.6,
    rotateDeg: -3,
  },
  {
    id: 'abstract_sim',
    title: 'Harmonic Field Waveforms',
    category: 'Abstract Simulation',
    videoUrl: '/media/cards/abstract_sim.mp4',
    lowResVideoUrl: '/media/cards/abstract_sim_lq.mp4',
    posterUrl: '/media/cards/abstract_sim_poster.jpg',
    aspect: '4:3',
    depth: 0.85,
    floatDurationSec: 10.8,
    floatDelaySec: 1.5,
    rotateDeg: 4,
  },
  {
    id: 'product_design',
    title: 'Titanium Spatial Synth',
    category: 'Industrial Design',
    videoUrl: '/media/cards/product_design.mp4',
    lowResVideoUrl: '/media/cards/product_design_lq.mp4',
    posterUrl: '/media/cards/product_design_poster.jpg',
    aspect: '4:3',
    depth: 0.6,
    floatDurationSec: 12.8,
    floatDelaySec: 0.9,
    rotateDeg: -2,
  },
  {
    id: 'space_cosmos',
    title: 'Orbital Ringed Horizon',
    category: 'Space & Cosmos',
    videoUrl: '/media/cards/space_cosmos.mp4',
    lowResVideoUrl: '/media/cards/space_cosmos_lq.mp4',
    posterUrl: '/media/cards/space_cosmos_poster.jpg',
    aspect: '3:4',
    depth: 0.8,
    floatDurationSec: 11.8,
    floatDelaySec: 1.1,
    rotateDeg: 2.5,
  },
];

export interface DashboardFeatureCard {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  targetView: WorkspaceView;
  subMode?: 'landing' | 'saas' | 'generate' | 'media-worlds' | 'focus-chat';
  mediaId: string;
}

export const DASHBOARD_FEATURE_CARDS: DashboardFeatureCard[] = [
  {
    id: 'ai-chat',
    title: 'AI Chat',
    subtitle: 'Multi-Model Dialogue',
    description: 'Branching conversations, context splitting, agent tools, and PDF export.',
    targetView: 'chat',
    subMode: 'focus-chat',
    mediaId: 'abstract_sim',
  },
  {
    id: 'universal-solver',
    title: 'Universal Problem Solver',
    subtitle: '24 Domains · 11 Specialists',
    description: 'Decompose complex problems with math, unit, CSP, and adversarial checks.',
    targetView: 'universal',
    mediaId: 'science_tech',
  },
  {
    id: 'website-builder',
    title: 'Website Builder',
    subtitle: 'Editorial & Product Sites',
    description: 'Compile multi-file React + Tailwind websites with SEO and runtime audit.',
    targetView: 'builder',
    subMode: 'landing',
    mediaId: 'architecture',
  },
  {
    id: 'app-builder',
    title: 'App Builder',
    subtitle: 'Interactive SaaS & 3D',
    description: 'Generate and live-preview full applications inside an isolated sandbox.',
    targetView: 'builder',
    subMode: 'saas',
    mediaId: '3d_objects',
  },
  {
    id: 'image-studio',
    title: 'Image Studio',
    subtitle: 'Raster & Vector Layers',
    description: 'Create high-resolution artwork, SVG layers, and visual edits.',
    targetView: 'images',
    subMode: 'generate',
    mediaId: 'digital_art',
  },
  {
    id: 'video-studio',
    title: 'Video Studio',
    subtitle: 'Motion & Spatial Worlds',
    description: 'Generate Veo video clips, Lyria soundscapes, and interactive worlds.',
    targetView: 'images',
    subMode: 'media-worlds',
    mediaId: 'space_cosmos',
  },
  {
    id: 'pdf-intelligence',
    title: 'PDF Intelligence',
    subtitle: 'Parse & Binary Export',
    description: 'Extract page-indexed tables or render structured multi-page PDF reports.',
    targetView: 'pdf-studio',
    mediaId: 'product_design',
  },
  {
    id: 'research-workspace',
    title: 'Research Workspace',
    subtitle: 'Grounded Web & Maps',
    description: 'Live web verification with source reliability tiers and place grounding.',
    targetView: 'research',
    mediaId: 'nature_landscape',
  },
];

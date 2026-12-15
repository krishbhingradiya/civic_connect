export interface CategoryGalleryImage {
  src: string;
  captionKey: string;
}

export interface CategoryVisualConfig {
  id: string;
  images: [CategoryGalleryImage, CategoryGalleryImage];
}

/**
 * Compact visual guide mapping for all 13 citizen grievance categories.
 * Every category has exactly 2 unique, real-world documentary photographs
 * and maps to localized strings under `categoryGuide.<id>` in en/hi/gu locales.
 */
export const CATEGORY_VISUAL_GUIDE: Record<string, CategoryVisualConfig> = {
  education: {
    id: 'education',
    images: [
      { src: '/assets/civic/cat-edu-building.jpg', captionKey: 'categoryGuide.education.img1' },
      { src: '/assets/civic/cat-edu-desks.jpg', captionKey: 'categoryGuide.education.img2' },
    ],
  },
  healthcare: {
    id: 'healthcare',
    images: [
      { src: '/assets/civic/cat-health-clinic.jpg', captionKey: 'categoryGuide.healthcare.img1' },
      { src: '/assets/civic/cat-health-ward.jpg', captionKey: 'categoryGuide.healthcare.img2' },
    ],
  },
  agriculture: {
    id: 'agriculture',
    images: [
      { src: '/assets/civic/cat-agriculture-crops.jpg', captionKey: 'categoryGuide.agriculture.img1' },
      { src: '/assets/civic/cat-agri-irrigation.jpg', captionKey: 'categoryGuide.agriculture.img2' },
    ],
  },
  water_management: {
    id: 'water_management',
    images: [
      { src: '/assets/civic/cat-water-leak.jpg', captionKey: 'categoryGuide.water_management.img1' },
      { src: '/assets/civic/cat-water-dirty.jpg', captionKey: 'categoryGuide.water_management.img2' },
    ],
  },
  sanitation_waste: {
    id: 'sanitation_waste',
    images: [
      { src: '/assets/civic/sanitation-waste.jpg', captionKey: 'categoryGuide.sanitation_waste.img1' },
      { src: '/assets/civic/cat-waste-dustbin.jpg', captionKey: 'categoryGuide.sanitation_waste.img2' },
    ],
  },
  environment: {
    id: 'environment',
    images: [
      { src: '/assets/civic/cat-environment-trees.jpg', captionKey: 'categoryGuide.environment.img1' },
      { src: '/assets/civic/cat-env-water.jpg', captionKey: 'categoryGuide.environment.img2' },
    ],
  },
  energy: {
    id: 'energy',
    images: [
      { src: '/assets/civic/cat-energy-pole.jpg', captionKey: 'categoryGuide.energy.img1' },
      { src: '/assets/civic/cat-energy-streetlight.jpg', captionKey: 'categoryGuide.energy.img2' },
    ],
  },
  rural_livelihoods: {
    id: 'rural_livelihoods',
    images: [
      { src: '/assets/civic/cat-rural-road.jpg', captionKey: 'categoryGuide.rural_livelihoods.img1' },
      { src: '/assets/civic/cat-rural-market.jpg', captionKey: 'categoryGuide.rural_livelihoods.img2' },
    ],
  },
  accessibility: {
    id: 'accessibility',
    images: [
      { src: '/assets/civic/cat-access-ramp.jpg', captionKey: 'categoryGuide.accessibility.img1' },
      { src: '/assets/civic/cat-access-sidewalk.jpg', captionKey: 'categoryGuide.accessibility.img2' },
    ],
  },
  urban_infrastructure: {
    id: 'urban_infrastructure',
    images: [
      { src: '/assets/civic/pothole-road.jpg', captionKey: 'categoryGuide.urban_infrastructure.img1' },
      { src: '/assets/civic/cat-urban-footpath.jpg', captionKey: 'categoryGuide.urban_infrastructure.img2' },
    ],
  },
  public_administration: {
    id: 'public_administration',
    images: [
      { src: '/assets/civic/cat-admin-queue.jpg', captionKey: 'categoryGuide.public_administration.img1' },
      { src: '/assets/civic/cat-admin-files.jpg', captionKey: 'categoryGuide.public_administration.img2' },
    ],
  },
  public_service_delivery: {
    id: 'public_service_delivery',
    images: [
      { src: '/assets/civic/cat-service-ration.jpg', captionKey: 'categoryGuide.public_service_delivery.img1' },
      { src: '/assets/civic/cat-service-bus.jpg', captionKey: 'categoryGuide.public_service_delivery.img2' },
    ],
  },
  other: {
    id: 'other',
    images: [
      { src: '/assets/civic/citizen-reporting.jpg', captionKey: 'categoryGuide.other.img1' },
      { src: '/assets/civic/field-inspection.jpg', captionKey: 'categoryGuide.other.img2' },
    ],
  },
};

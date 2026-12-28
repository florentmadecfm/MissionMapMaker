// CONOPS du produit — point d'entrée unique (lot A de l'audit : découpage
// de l'ancien conops.ts de 1 655 lignes, sans changement de comportement).
// Les écrans et les tests importent toujours depuis './conops' ; chaque
// partie vit dans son module :
// - conopsDocument : modèle du document, sections, assemblage (buildConops) ;
// - conopsHypotheses : hypothèses du cadrage (statut, alerte « tombée ») ;
// - conopsScenarios : scénarios opérationnels (familles, fiches, contexte IA) ;
// - conopsIndicators : indicateurs de l'étape Scénariser ;
// - conopsChecklist : bonnes pratiques et estimation du nombre de pages ;
// - conopsNeeds : besoins révélés → exigences (Exiger) ;
// - conopsChallenges : revue contradictoire (Éprouver) ;
// - conopsSnapshots : versions validées (Annexe C).
export * from './conopsDocument'
export * from './conopsHypotheses'
export * from './conopsScenarios'
export * from './conopsIndicators'
export * from './conopsChecklist'
export * from './conopsNeeds'
export * from './conopsChallenges'
export * from './conopsSnapshots'
export * from './conopsImpacts'

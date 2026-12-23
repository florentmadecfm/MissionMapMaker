import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api } from '../../api/client'
import type { ActivityRef, Product, ProjectSummary, Project, Specification } from '../../api/types'
import { Spinner } from '../../components/Spinner'
import { nextCode } from './codes'
import type { ActivityRow } from './mergeSpecDraftsAcrossMissions'
import { formatActivityList, phaseNameOf, rowsNotIn } from './activityDelta'
import { useSpecGeneration } from './specGeneration'
import { withTraceLinks } from './specPipeline'
import { awaitsSpecification, OUT_OF_PRODUCT } from './productVersions'
import { exportSpecsToExcel } from './exportSpecs'
import { RobotFrameworkExport } from './RobotFrameworkExport'
import { activityLabel, rowsBySpecOf, SpecificationList } from './SpecificationList'
import { TestScenariosPanel } from './TestScenariosPanel'
import { mergeScoped, userStoriesCountLabel, userStoriesCountTitle } from './traceability'
import { type SubTab, useTraceFocus } from './useTraceFocus'
import { UserStoriesPanel } from './UserStoriesPanel'

export type { SubTab } from './useTraceFocus'

function newId(prefix: string) {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`
}

interface Props {
  product: Product
  // Marque le brouillon du produit "sale" avant de l'appliquer — mêmes
  // garanties que setDraftDirty dans ProductsScreen.tsx (qui fournit cette
  // fonction), autosave débouncée gérée là-bas.
  onChange: (product: Product) => void
  // Missions déjà filtrées sur CE produit (ProductsScreen.tsx) — la
  // traçabilité/génération de ce panneau porte sur leur variante CIBLE
  // (ADR : décision utilisateur lors du déplacement des specs/tests vers
  // le produit, seule la Cible participe désormais à la traçabilité).
  linkedMissions: ProjectSummary[]
  // Rafraîchit la liste de missions du shell après une sauvegarde directe
  // d'une mission depuis ce panneau (liaison d'une activité, génération,
  // suppression d'une spécification) — même rôle que onMissionsChanged
  // dans ProductsScreen.tsx (ex. after handleLinkMission).
  onMissionsChanged: () => void
  // Sous-onglet imposé par la visite guidée (WelcomeTour.tsx) — undefined
  // en usage normal, où subTab reste piloté uniquement par les clics
  // ci-dessous. Même patron que l'ancien SpecificationsPanel.tsx.
  forcedSubTab?: SubTab
  // Missions à afficher directement, sans passer par l'API (visite guidée
  // uniquement, ProjectShell.tsx) — TOUR_DEMO_PROJECT n'est jamais
  // persisté, donc `api.getProject(TOUR_DEMO_PROJECT_ID)` échouerait
  // (404) si on le laissait suivre le chemin normal ci-dessous. undefined
  // en usage normal (le comportement par défaut, basé sur `linkedMissions`,
  // reste inchangé).
  demoMissionProjects?: Project[]
  // Élément à montrer à l'ouverture (puce SSS/User Story/test cliquée dans
  // la mission map, voir ProjectShell.openProductItem) — sous-onglet donné
  // par forcedSubTab.
  forcedFocusId?: string
  // Ouvre une mission sur sa variante Cible (lien depuis une activité
  // tracée) — absent pendant la visite guidée.
  onOpenMission?: (missionId: string) => void
  // Étape 6 du parcours : « Besoins → exigences » (besoins révélés par les
  // scénarios), rendu dans son propre sous-onglet ; needsPending = besoins
  // encore sans SSS (pastille).
  needs?: ReactNode
  needsPending?: number
}

// Onglet "Spécification et VV" de ProductsScreen.tsx — déplacé depuis
// l'ancien onglet mission "Spécifications" (SpecificationsPanel.tsx,
// features/specifications) lors du passage des spécifications/tests au
// niveau du PRODUIT : une exigence qualifie le produit, pas une mission,
// et doit pouvoir tracer des activités réparties sur plusieurs missions
// rattachées au même produit. Charge le Project complet de chaque mission
// liée (pour leur variante CIBLE uniquement, voir activityRows ci-dessous)
// — même patron que KpiMissionImpact.tsx (ProductsScreen.tsx, vue
// 'impact'), mais en état local indépendant : ce panneau sauvegarde
// directement une mission dès qu'une de ses activités change (liaison
// depuis la carte d'une spécification), jamais via l'autosave de
// ProductsScreen (qui ne porte que sur le produit).
export function ProductSpecVVPanel({
  product,
  onChange,
  linkedMissions,
  onMissionsChanged,
  forcedSubTab,
  demoMissionProjects,
  forcedFocusId,
  onOpenMission,
  needs,
  needsPending = 0,
}: Props) {
  // Sous-onglet actif et navigation par les puces (liens croisés), voir
  // useTraceFocus.ts.
  const { subTab, setSubTab, navigate } = useTraceFocus(forcedSubTab, forcedFocusId)
  // Sous-onglets hors éléments de traçabilité (refonte ergonomique) :
  // besoins révélés, et export / Robot Framework — rangés à part plutôt
  // qu'en tête de l'étape. null = un des sous-onglets SSS / US / tests.
  const [pane, setPane] = useState<'needs' | 'export' | null>(null)
  useEffect(() => {
    setPane(null)
  }, [subTab, forcedSubTab, forcedFocusId])
  const showTab = (tab: SubTab) => {
    setPane(null)
    setSubTab(tab)
  }

  const [missionProjects, setMissionProjects] = useState<Project[]>([])
  const [loadingMissions, setLoadingMissions] = useState(false)
  const [missionsError, setMissionsError] = useState<string | null>(null)
  const [mutationError, setMutationError] = useState<string | null>(null)

  // Générations exécutées par le shell (specGeneration.ts) : elles
  // continuent si l'on quitte cet onglet ou l'écran Produits ; progression
  // et bilan s'affichent dans le bandeau global.
  const generation = useSpecGeneration()
  const generating = generation.runningProductId !== null
  const [exportError, setExportError] = useState<string | null>(null)
  // Périmètre : tout le produit, ou une mission (ce que trace sa Cible) —
  // remplace l'onglet « Spécifications et VV » de l'ancien écran Mission.
  const [scopeMissionId, setScopeMissionId] = useState('')
  // SSS ajoutées à la main pendant un filtrage : pas encore tracées, elles
  // resteraient sinon invisibles dans le périmètre.
  const [addedSpecIds, setAddedSpecIds] = useState<string[]>([])

  // Versions toujours à jour du produit et des missions chargées, lues à
  // la FIN d'une génération (plusieurs appels LLM, jusqu'à quelques
  // minutes) : les valeurs capturées au clic seraient alors périmées, et
  // les réappliquer effacerait ce que l'utilisateur a modifié entre-temps
  // (voir applyProductChanges/withTraceLinks, specPipeline.ts).
  const productRef = useRef(product)
  productRef.current = product

  // Clé stable (liste d'ids triée) plutôt que `linkedMissions` lui-même
  // (un nouveau tableau à chaque rendu de ProductsScreen, qui le recalcule
  // par filter()) : sans elle, cet effet se redéclencherait à CHAQUE
  // rendu du parent, pas seulement quand l'ensemble de missions liées
  // change réellement.
  const linkedMissionIds = [...linkedMissions.map((m) => m.id)].sort().join(',')

  useEffect(() => {
    if (demoMissionProjects) {
      setMissionProjects(demoMissionProjects)
      return
    }
    const ids = linkedMissions.map((m) => m.id)
    if (ids.length === 0) {
      setMissionProjects([])
      return
    }
    setLoadingMissions(true)
    setMissionsError(null)
    Promise.all(ids.map((id) => api.getProject(id)))
      .then(setMissionProjects)
      .catch((e) => setMissionsError(String(e)))
      .finally(() => setLoadingMissions(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedMissionIds, demoMissionProjects])

  // Une mission liée enregistrée ailleurs (sa carte modifiée dans
  // Cartographier, liens posés par une génération) : relue sans bandeau de
  // chargement, pour que les liens et le périmètre « Mission » restent à
  // jour sans quitter l'étape.
  const linkedMissionsVersion = linkedMissions
    .map((m) => `${m.id}@${m.updatedAt}`)
    .sort()
    .join(',')
  const firstVersion = useRef(linkedMissionsVersion)
  useEffect(() => {
    if (demoMissionProjects || firstVersion.current === linkedMissionsVersion) return
    firstVersion.current = linkedMissionsVersion
    const ids = linkedMissions.map((m) => m.id)
    if (ids.length === 0) return
    Promise.all(ids.map((id) => api.getProject(id)))
      .then(setMissionProjects)
      .catch(() => {
        // Relecture opportuniste : l'état chargé reste affiché.
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedMissionsVersion, demoMissionProjects])

  // Activités CIBLE de toutes les missions liées, aplaties en une seule
  // liste avec de quoi retrouver leur mission/acteur d'origine — une
  // mission sans cible (target absent, jamais créée) ne contribue aucune
  // ligne : seule la Cible participe à la traçabilité d'un produit.
  const activityRows: ActivityRow[] = missionProjects.flatMap((mp) => {
    if (!mp.target) return []
    return mp.target.activities.map((activity) => ({
      missionId: mp.id,
      missionName: mp.name,
      actorName: mp.target!.actors.find((a) => a.id === activity.actorId)?.name ?? '',
      activity,
    }))
  })
  // Mêmes lignes, enrichies du nom de phase — nécessaire pour comparer des
  // activités ENTRE missions (voir activityDelta.ts), jamais utile avant.
  const activityRowsWithPhase = activityRows.map((r) => {
    const mp = missionProjects.find((p) => p.id === r.missionId)
    return { ...r, phaseName: mp ? phaseNameOf(mp, r.activity) : '' }
  })
  const unspecifiedCount = activityRows.filter((r) => awaitsSpecification(r.activity)).length
  const outOfProductCount = activityRows.filter((r) => r.activity.productVersionId === OUT_OF_PRODUCT).length
  // Missions dont le lien au produit est trop récent pour avoir déjà été
  // pris en compte dans les SSS/VV (product.pendingImpactReviewMissionIds,
  // ProductsScreen.handleLinkMission) — fait apparaître le bandeau
  // d'analyse d'impact ci-dessous. Résolu par nom via `linkedMissions`
  // (pas missionProjects, pas encore forcément chargé).
  const pendingImpactMissions = linkedMissions.filter((m) => product.pendingImpactReviewMissionIds.includes(m.id))
  // Pour chaque mission en attente d'analyse, le DELTA réel qu'elle
  // apporte : ses activités dont AUCUNE autre mission actuellement liée
  // ne porte déjà l'équivalent (acteur + phase + nom, voir
  // activityDelta.ts) — demande explicite : n'analyser/ne générer que ce
  // qui est réellement nouveau, pas refaire tourner le LLM sur des
  // activités déjà couvertes par une autre mission du même produit.
  const pendingImpactDelta = pendingImpactMissions.map((m) => {
    const ownRows = activityRowsWithPhase.filter((r) => r.missionId === m.id)
    const otherRows = activityRowsWithPhase.filter((r) => r.missionId !== m.id)
    return { missionId: m.id, missionName: m.name, newRows: rowsNotIn(ownRows, otherRows) }
  })
  const pendingImpactDeltaRows = pendingImpactDelta.flatMap((d) => d.newRows)
  // Missions liées dont la variante Cible n'existe pas encore (jamais
  // créée, voir VariantToggle.tsx côté mission) — la cause la plus
  // fréquente d'un bouton "Proposer les SSS…"/"Analyser l'impact" grisé
  // juste après avoir lié une mission toute neuve : activityRows reste
  // VIDE pour elle (seule la Cible participe à la traçabilité, voir le
  // commentaire ci-dessus), donc rien à envoyer au LLM tant qu'elle n'a
  // pas de Cible — signalement explicite ci-dessous plutôt qu'un bouton
  // désactivé sans explication (signalement utilisateur).
  const missionsWithoutTarget = missionProjects.filter((mp) => !mp.target)
  // Spécifications qu'AUCUNE activité Cible des missions ACTUELLEMENT
  // liées ne référence plus — après la déliaison d'une mission
  // (ProductsScreen.handleUnlinkMission), une spécification qui n'était
  // justifiée QUE par ses activités tombe dans ce cas : signalement
  // déterministe (pas un appel LLM, rien de nouveau à générer) à côté de
  // chaque spécification concernée dans le sous-onglet "Spécifications",
  // pour que l'utilisateur juge lui-même si elle reste pertinente. Laissé
  // TEL QUEL (pas restreint au delta ci-dessous) : reste correct quelle
  // que soit l'origine de l'orphelinat, toujours recalculé à chaque rendu.
  const referencedSpecIds = new Set(activityRows.flatMap((r) => r.activity.traceLinks))
  const orphanedSpecIds = new Set(product.specifications.filter((s) => !referencedSpecIds.has(s.id)).map((s) => s.id))
  // Missions récemment DÉLIÉES de ce produit
  // (product.pendingScopeReviewMissionIds, ProductsScreen.
  // handleUnlinkMission) — fait apparaître le bandeau "le périmètre a
  // changé" ci-dessous. Des ID (la mission n'est plus rattachée, mais son
  // Project reste consultable, voir l'effet ci-dessous) : impossible de
  // les résoudre via linkedMissions, qui ne contient que les missions
  // ENCORE liées.
  const pendingScopeReviewIds = product.pendingScopeReviewMissionIds
  const pendingScopeReviewIdsKey = [...pendingScopeReviewIds].sort().join(',')

  // Recharge le Project complet de chaque mission en attente de revue de
  // périmètre — nécessaire pour calculer le delta exact de ce qu'elle
  // apportait (voir pendingScopeDelta ci-dessous) : contrairement aux
  // missions encore liées (missionProjects ci-dessus), celles-ci ne sont
  // plus dans `linkedMissions`. Une mission dont le Project a lui aussi
  // été supprimé depuis (suppression distincte de la déliaison) échoue en
  // silence et disparaît simplement du delta affiché — cas limite accepté,
  // pas critique (le bandeau reste correct pour les autres missions).
  const [scopeReviewMissionProjects, setScopeReviewMissionProjects] = useState<Project[]>([])
  const [loadingScopeReview, setLoadingScopeReview] = useState(false)
  useEffect(() => {
    if (pendingScopeReviewIds.length === 0) {
      setScopeReviewMissionProjects([])
      return
    }
    setLoadingScopeReview(true)
    Promise.all(pendingScopeReviewIds.map((id) => api.getProject(id).catch(() => null)))
      .then((results) => setScopeReviewMissionProjects(results.filter((p): p is Project => p !== null)))
      .finally(() => setLoadingScopeReview(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingScopeReviewIdsKey])

  const scopeReviewRows = scopeReviewMissionProjects.flatMap((mp) => {
    if (!mp.target) return []
    return mp.target.activities.map((activity) => ({
      missionId: mp.id,
      missionName: mp.name,
      actorName: mp.target!.actors.find((a) => a.id === activity.actorId)?.name ?? '',
      phaseName: phaseNameOf(mp, activity),
      activity,
    }))
  })
  // Pour chaque mission déliée en attente de revue, le DELTA réel qu'elle
  // retire : ses activités dont AUCUNE mission ACTUELLEMENT liée ne porte
  // déjà l'équivalent — symétrique de pendingImpactDelta ci-dessus.
  const pendingScopeDelta = scopeReviewMissionProjects.map((mp) => {
    const ownRows = scopeReviewRows.filter((r) => r.missionId === mp.id)
    return { missionId: mp.id, missionName: mp.name, removedRows: rowsNotIn(ownRows, activityRowsWithPhase) }
  })

  const missionProjectsRef = useRef(missionProjects)
  missionProjectsRef.current = missionProjects

  // Activités Cible qui tracent chaque spécification — affichées (liens
  // vers la mission) sur les cartes SSS et User Story, et transmises au
  // LLM (rôle "En tant que…" des User Stories générées depuis l'onglet
  // User Stories).
  const rowsBySpec = rowsBySpecOf(activityRows)
  const activitiesBySpec = new Map<string, ActivityRef[]>(
    [...rowsBySpec].map(([specId, rows]) => [specId, rows.map((r) => ({ name: r.activity.name, actorName: r.actorName }))]),
  )

  // Liens posés par une génération terminée (même si elle a été lancée
  // ailleurs) : reportés sur les missions chargées ici, pour que les cartes
  // affichent aussitôt leurs activités sans recharger les missions.
  const { subscribe } = generation
  useEffect(
    () =>
      subscribe((event) => {
        if (event.productId !== product.id) return
        const validSpecIds = new Set(event.after.specifications.map((s) => s.id))
        setMissionProjects((prev) =>
          prev.map((p) => {
            const links = event.links.get(p.id)
            return links ? withTraceLinks(p, links, validSpecIds) : p
          }),
        )
      }),
    [subscribe, product.id],
  )

  async function saveMissionProject(updated: Project) {
    const saved = await api.saveProject(updated)
    setMissionProjects((prev) => prev.map((p) => (p.id === saved.id ? saved : p)))
    onMissionsChanged()
    return saved
  }

  // Partagé par les deux déclencheurs de génération de ce panneau :
  // `handleGenerateSss` (bouton général, TOUTES les activités sans
  // spécification, quelle que soit leur origine) et `handleAnalyzeImpact`
  // (bandeau d'impact, SEULEMENT le delta des missions en attente — voir
  // pendingImpactDelta) — seule la liste d'activités envoyée au LLM change.
  // Chaîne complète SSS → User Stories Gherkin → tests V&V, exécutée par le
  // shell (voir specGeneration.ts) ; toute (re)génération vaut analyse
  // faite : la liste des missions en attente de revue est vidée.
  function generateSss(rows: ActivityRow[]) {
    if (rows.length === 0) return
    generation.start({ kind: 'activities', productId: product.id, rows }, `Produit « ${product.name} »`)
  }

  // Bouton général "Proposer les SSS…" : TOUTES les activités sans
  // spécification, parmi TOUTES les missions liées au produit — inchangé
  // par rapport à avant ce lot, reste le filet de sécurité qui couvre
  // aussi les trous non liés à une liaison/déliaison récente.
  function handleGenerateSss() {
    generateSss(activityRows.filter((r) => awaitsSpecification(r.activity)))
  }

  // Bandeau d'impact (mission(s) récemment liée(s)) : seulement le DELTA
  // réellement nouveau par rapport aux autres missions déjà liées (voir
  // pendingImpactDelta) — demande explicite, pas le même ensemble que le
  // bouton général ci-dessus.
  function handleAnalyzeImpact() {
    // « Hors produit » (vue CONOPS) : jamais d'exigence à générer, même
    // pour une activité nouvelle.
    generateSss(pendingImpactDeltaRows.filter((r) => r.activity.productVersionId !== OUT_OF_PRODUCT))
  }

  function addSpec() {
    const spec: Specification = {
      id: newId('spec'),
      code: nextCode('SPEC', product.specifications.map((s) => s.code)),
      type: 'StakeholderNeed',
      text: '',
      status: 'draft',
      priority: 'must',
    }
    onChange({ ...product, specifications: [...product.specifications, spec] })
    if (scopeMissionId) setAddedSpecIds((ids) => [...ids, spec.id])
  }

  function updateSpec(id: string, patch: Partial<Specification>) {
    onChange({ ...product, specifications: product.specifications.map((s) => (s.id === id ? { ...s, ...patch } : s)) })
  }

  // Retire la spécification du produit ET nettoie les liens de
  // traçabilité pendants dans CHAQUE mission liée (sa variante Cible) —
  // contrairement à l'ancien SpecificationsPanel.tsx (une seule mission,
  // un seul objet à mettre à jour dans le même onChange), ce nettoyage
  // touche potentiellement plusieurs missions : sauvegardes directes,
  // best-effort (une mission en échec n'empêche pas le retrait côté
  // produit, déjà fait, ni le nettoyage des autres).
  // Ses User Stories et ses tests disparaissent avec elle (ils n'ont plus
  // d'objet ; Product.Validate refuserait d'ailleurs une référence
  // pendante).
  function removeSpec(id: string) {
    onChange({
      ...product,
      specifications: product.specifications.filter((s) => s.id !== id),
      userStories: product.userStories.filter((us) => us.specificationId !== id),
      testScenarios: product.testScenarios.filter((t) => t.specificationId !== id),
    })
    setMutationError(null)
    for (const mp of missionProjects) {
      if (!mp.target || !mp.target.activities.some((a) => a.traceLinks.includes(id))) continue
      const updatedActivities = mp.target.activities.map((a) =>
        a.traceLinks.includes(id) ? { ...a, traceLinks: a.traceLinks.filter((specId) => specId !== id) } : a,
      )
      saveMissionProject({ ...mp, target: { ...mp.target, activities: updatedActivities } }).catch((e) =>
        setMutationError(String(e)),
      )
    }
  }

  // "Ignorer" du bandeau d'impact (pendingImpactReviewMissionIds) : vide la
  // liste sans lancer d'appel IA — l'utilisateur juge l'analyse inutile
  // pour cette mission (ex. elle ne touche aucune activité déjà spécifiée).
  function dismissImpactReview() {
    onChange({ ...product, pendingImpactReviewMissionIds: [] })
  }

  // "Revoir les spécifications" du bandeau de périmètre réduit (déliaison)
  // : ouvre le sous-onglet "Spécifications", où chaque spécification
  // désormais orphaline (orphanedSpecIds) porte un avertissement — et vide
  // la liste d'attente, comme pour le bandeau d'impact ci-dessus (la revue
  // a été ouverte, inutile de la redemander tant qu'aucune autre mission
  // n'est déliée).
  function reviewScope() {
    setSubTab('specifications')
    onChange({ ...product, pendingScopeReviewMissionIds: [] })
  }

  function dismissScopeReview() {
    onChange({ ...product, pendingScopeReviewMissionIds: [] })
  }

  // Mise à jour OPTIMISTE de missionProjects avant même l'envoi (plutôt que
  // d'attendre la réponse de saveMissionProject, voir son commentaire) :
  // la case cochée/décochée est une action ponctuelle d'un clic, pas une
  // frappe continue — sans cet affichage immédiat, la case reviendrait
  // visuellement en arrière le temps de l'aller-retour réseau (sauvegarde
  // directe de CETTE mission, hors de l'autosave débouncée du produit)
  // avant de se recocher d'elle-même une fois la réponse arrivée, un
  // comportement déroutant pour un simple clic. Repli explicite sur l'état
  // précédent si la sauvegarde échoue (mutationError déjà affiché).
  function handleToggleTraceLink(missionId: string, activityId: string, specId: string) {
    const mp = missionProjects.find((p) => p.id === missionId)
    if (!mp?.target) return
    setMutationError(null)
    const updatedActivities = mp.target.activities.map((a) => {
      if (a.id !== activityId) return a
      const linked = a.traceLinks.includes(specId)
      return { ...a, traceLinks: linked ? a.traceLinks.filter((id) => id !== specId) : [...a.traceLinks, specId] }
    })
    const optimistic: Project = { ...mp, target: { ...mp.target, activities: updatedActivities } }
    setMissionProjects((prev) => prev.map((p) => (p.id === missionId ? optimistic : p)))
    api
      .saveProject(optimistic)
      .then((saved) => {
        setMissionProjects((prev) => prev.map((p) => (p.id === saved.id ? saved : p)))
        onMissionsChanged()
      })
      .catch((e) => {
        setMutationError(String(e))
        setMissionProjects((prev) => prev.map((p) => (p.id === missionId ? mp : p)))
      })
  }

  // Périmètre des listes et des exports (Excel, Robot Framework).
  const scopeMission = linkedMissions.find((m) => m.id === scopeMissionId)
  const scopeSpecIds = scopeMission
    ? new Set(
        product.specifications
          .filter((sp) => addedSpecIds.includes(sp.id) || (rowsBySpec.get(sp.id) ?? []).some((r) => r.missionId === scopeMission.id))
          .map((sp) => sp.id),
      )
    : null
  const scoped = scopeSpecIds
    ? {
        specifications: product.specifications.filter((sp) => scopeSpecIds.has(sp.id)),
        userStories: product.userStories.filter((us) => scopeSpecIds.has(us.specificationId)),
        testScenarios: product.testScenarios.filter((t) => scopeSpecIds.has(t.specificationId)),
      }
    : { specifications: product.specifications, userStories: product.userStories, testScenarios: product.testScenarios }
  // Modification faite dans le périmètre : fusionnée dans les listes
  // complètes du produit (rien n'est perdu hors périmètre).
  const mergeInScope = (patch: Partial<Pick<Product, 'specifications' | 'userStories' | 'testScenarios'>>) => {
    const latest = productRef.current
    const next = { ...latest }
    if (patch.specifications)
      next.specifications = scopeSpecIds ? mergeScoped(latest.specifications, scoped.specifications, patch.specifications) : patch.specifications
    if (patch.userStories) next.userStories = scopeSpecIds ? mergeScoped(latest.userStories, scoped.userStories, patch.userStories) : patch.userStories
    if (patch.testScenarios) next.testScenarios = scopeSpecIds ? mergeScoped(latest.testScenarios, scoped.testScenarios, patch.testScenarios) : patch.testScenarios
    onChange(next)
  }

  const approvedCount = product.specifications.filter((sp) => sp.status === 'approved').length
  const testedCount = product.specifications.filter((sp) => product.testScenarios.some((t) => t.specificationId === sp.id)).length

  return (
    <div className="editor">
      {!demoMissionProjects && linkedMissions.length === 0 && (
        <p className="placeholder">
          Aucune mission rattachée à ce produit pour l'instant — rattachez-en au moins une (étape 2, Cartographier ›
          « Gérer les missions rattachées ») pour générer des spécifications et les relier à leurs activités.
        </p>
      )}
      {pendingImpactMissions.length > 0 && (
        <div className="impact-review-banner">
          <p>
            {pendingImpactMissions.length === 1
              ? `La mission « ${pendingImpactMissions[0].name} » vient d'être liée à ce produit`
              : `${pendingImpactMissions.length} missions viennent d'être liées à ce produit (${pendingImpactMissions.map((m) => m.name).join(', ')})`}{' '}
            —{' '}
            {loadingMissions ? (
              'calcul du delta d’activités en cours…'
            ) : pendingImpactDeltaRows.length === 0 ? (
              "aucune nouvelle activité par rapport aux missions déjà liées, rien à analyser."
            ) : (
              <>
                {pendingImpactDeltaRows.length} nouvelle{pendingImpactDeltaRows.length > 1 ? 's' : ''} activité
                {pendingImpactDeltaRows.length > 1 ? 's' : ''} à analyser : {formatActivityList(pendingImpactDeltaRows)}.
              </>
            )}
          </p>
          <div className="impact-review-banner-actions">
            <button
              type="button"
              className="btn-primary"
              onClick={handleAnalyzeImpact}
              disabled={generating || loadingMissions || pendingImpactDeltaRows.length === 0}
            >
              {generating ? 'Analyse…' : "Analyser l'impact"}
            </button>
            <button type="button" onClick={dismissImpactReview} disabled={generating}>
              Ignorer
            </button>
          </div>
        </div>
      )}
      {pendingScopeReviewIds.length > 0 && (
        <div className="impact-review-banner">
          <p>
            {/* Le COMPTE vient de pendingScopeReviewIds (connu immédiatement,
                voir product.pendingScopeReviewMissionIds) — les NOMS de
                pendingScopeDelta (dérivés d'un fetch par id, voir
                scopeReviewMissionProjects) ne sont ajoutés qu'une fois
                disponibles, pour ne jamais afficher un compte erroné
                pendant le chargement. */}
            {pendingScopeReviewIds.length === 1
              ? `La mission${pendingScopeDelta[0] ? ` « ${pendingScopeDelta[0].missionName} »` : ''} a été retirée de ce produit`
              : `${pendingScopeReviewIds.length} missions ont été retirées de ce produit${pendingScopeDelta.length > 0 ? ` (${pendingScopeDelta.map((d) => d.missionName).join(', ')})` : ''}`}{' '}
            —{' '}
            {loadingScopeReview ? (
              'calcul du delta d’activités en cours…'
            ) : (() => {
              const removedRows = pendingScopeDelta.flatMap((d) => d.removedRows)
              return removedRows.length === 0
                ? 'toutes ses activités restent couvertes par les missions restantes, rien à revoir.'
                : `${removedRows.length} activité${removedRows.length > 1 ? 's' : ''} ne ${removedRows.length > 1 ? 'sont' : 'est'} plus couverte${removedRows.length > 1 ? 's' : ''} : ${formatActivityList(removedRows)}.`
            })()}
          </p>
          <div className="impact-review-banner-actions">
            <button type="button" className="btn-primary" onClick={reviewScope}>
              Revoir les spécifications
            </button>
            <button type="button" onClick={dismissScopeReview}>
              Ignorer
            </button>
          </div>
        </div>
      )}
      {missionsError && <p className="error">{missionsError}</p>}
      {mutationError && <p className="error">{mutationError}</p>}
      {/* Explique pourquoi "Proposer les SSS…"/"Analyser l'impact" sont
          grisés quand il n'y a tout simplement RIEN à envoyer au LLM (zéro
          activité Cible parmi les missions liées) — placé ici (avant les
          sous-onglets, pas dans celui "Spécifications" seulement) pour
          rester visible même si l'utilisateur est sur "Tests V&V" ou
          "User Stories" quand il clique sur le bandeau
          ci-dessus. Signalement utilisateur : le bouton restait grisé
          sans aucune explication juste après avoir lié une mission. */}
      {!loadingMissions && !missionsError && linkedMissions.length > 0 && activityRows.length === 0 && (
        <p className="placeholder">
          {missionsWithoutTarget.length > 0
            ? `Aucune activité Cible disponible pour l'instant : ${missionsWithoutTarget.map((m) => m.name).join(', ')} n'${missionsWithoutTarget.length > 1 ? 'ont' : 'a'} pas encore de variante Cible — ouvrez la mission et cliquez sur « + Créer la cible » pour pouvoir générer des spécifications.`
            : "Les missions liées n'ont pas encore d'activité dans leur variante Cible."}
        </p>
      )}

      <div className="scenario-indicators spec-indicators" aria-label="Indicateurs des exigences">
        <SpecTile label="Exigences (SSS)" value={String(product.specifications.length)} detail={`${approvedCount} approuvée(s)`} ok={product.specifications.length > 0 && approvedCount === product.specifications.length} />
        <SpecTile label="User Stories" value={String(product.userStories.length)} detail="Gherkin, par exigence" ok={product.userStories.length > 0} />
        <SpecTile label="Tests V&V" value={String(product.testScenarios.length)} detail="scénarios de test" ok={product.testScenarios.length > 0} />
        <SpecTile
          label="Exigences testées"
          value={`${testedCount}/${product.specifications.length}`}
          detail="au moins un test chacune"
          ok={product.specifications.length > 0 && testedCount === product.specifications.length}
        />
        {needs !== undefined && (
          <SpecTile label="Besoins à traduire" value={String(needsPending)} detail="besoins révélés sans SSS" ok={needsPending === 0} />
        )}
      </div>

      <nav className="tabs subtabs">
        {needs !== undefined && (
          <button type="button" className={pane === 'needs' ? 'active' : ''} onClick={() => setPane('needs')}>
            Besoins → exigences{needsPending > 0 ? ` (${needsPending})` : ''}
          </button>
        )}
        <button type="button" className={pane === null && subTab === 'specifications' ? 'active' : ''} onClick={() => showTab('specifications')}>
          Spécifications
        </button>
        <button
          type="button"
          className={pane === null && subTab === 'stories' ? 'active' : ''}
          title={userStoriesCountTitle(scoped.userStories)}
          onClick={() => showTab('stories')}
        >
          User Stories{userStoriesCountLabel(scoped.userStories)}
        </button>
        <button type="button" className={pane === null && subTab === 'tests' ? 'active' : ''} onClick={() => showTab('tests')}>
          Tests V&V{scoped.testScenarios.length > 0 ? ` (${scoped.testScenarios.length})` : ''}
        </button>
        <button type="button" className={pane === 'export' ? 'active' : ''} onClick={() => setPane('export')}>
          Export et Robot Framework
        </button>
        {linkedMissions.length > 0 && pane !== 'needs' && (
          <label className="spec-scope">
            Mission
            <select
              aria-label="Périmètre des exigences"
              value={scopeMissionId}
              onChange={(e) => {
                setScopeMissionId(e.target.value)
                setAddedSpecIds([])
              }}
            >
              <option value="">toutes (produit)</option>
              {linkedMissions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </nav>

      {pane === 'needs' && needs}

      {pane === 'export' && (
        <section className="spec-export-pane">

          {/* Export de TOUTES les exigences du produit : cumul des missions
              rattachées (demande utilisateur), avec pour chacune ses missions
              et activités d'origine. */}
          <section className="spec-excel-export" aria-label="Spécifications (Excel)">
            <div className="robot-export-row">
              <h4>Spécifications (Excel)</h4>
              <button
                type="button"
                onClick={() => {
                  setExportError(null)
                  exportSpecsToExcel({
                    title: `Spécifications - ${scopeMission ? scopeMission.name : product.name}`,
                    scope: scopeMission
                      ? `Mission « ${scopeMission.name} » (Cible) — produit « ${product.name} »`
                      : `Produit « ${product.name} » — cumul des missions rattachées${linkedMissions.length > 0 ? ` : ${linkedMissions.map((m) => m.name).join(', ')}` : ''}`,
                    ...scoped,
                    rowsBySpec,
                    versions: product.versions,
                  }).catch((e) => setExportError(String(e)))
                }}
                disabled={scoped.specifications.length === 0}
              >
                Exporter les spécifications (Excel)
              </button>
            </div>
            <p className="robot-export-hint">
              {scopeMission
                ? `Les exigences que trace la Cible de « ${scopeMission.name} » (sélecteur Mission), avec leurs User Stories, leurs tests et les activités d’origine.`
                : 'Toutes les exigences du produit (cumul des missions rattachées), avec leurs User Stories, leurs tests et les activités d’origine.'}
            </p>
            {exportError && <span className="error">{exportError}</span>}
          </section>
          <RobotFrameworkExport
            product={product}
            onChangeDir={(robotFrameworkDir) => onChange({ ...product, robotFrameworkDir })}
            missionScope={scopeSpecIds && scopeMission ? { specIds: [...scopeSpecIds], missionName: scopeMission.name } : undefined}
            disabled={demoMissionProjects !== undefined}
          />
        </section>
      )}

      {pane === null && subTab === 'specifications' && (
        <section>
          <div className="nl-actions">
            <button
              type="button"
              className={`btn-primary${generating ? ' btn-loading' : ''}`}
              onClick={handleGenerateSss}
              disabled={generating || unspecifiedCount === 0 || loadingMissions}
            >
              {generating ? (
                <>
                  <Spinner /> Génération…
                </>
              ) : (
                `Proposer les SSS, User Stories et tests pour les activités sans spécification (IA)${unspecifiedCount > 0 ? ` (${unspecifiedCount})` : ''}`
              )}
            </button>
          </div>
          {unspecifiedCount === 0 && activityRows.length > 0 && (
            <p className="generate-info">
              Toutes les activités (Cible) des missions liées ont déjà une spécification liée{outOfProductCount > 0 ? ` (${outOfProductCount} hors produit, sans spécification à générer)` : ''}.
            </p>
          )}

          <SpecificationList
            specifications={scoped.specifications}
            allSpecifications={product.specifications}
            userStories={product.userStories}
            testScenarios={product.testScenarios}
            rowsBySpec={rowsBySpec}
            orphanedSpecIds={!loadingMissions && linkedMissions.length > 0 ? orphanedSpecIds : undefined}
            onUpdate={updateSpec}
            onRemove={removeSpec}
            onAdd={addSpec}
            onNavigate={navigate}
            onOpenMission={onOpenMission}
            linkableRows={demoMissionProjects ? undefined : activityRows}
            onToggleLink={
              demoMissionProjects ? undefined : (row, specId) => handleToggleTraceLink(row.missionId, row.activity.id, specId)
            }
          />
          {/* Périmètre d'une mission : reprendre une exigence déjà rédigée
              pour une autre mission du produit ; elle apparaît ici, il reste
              à la relier à une activité depuis sa carte. */}
          {scopeSpecIds && product.specifications.some((sp) => !scopeSpecIds.has(sp.id)) && (
            <div className="item-add">
              <select
                aria-label="Reprendre une spécification du produit"
                value=""
                onChange={(e) => {
                  const id = e.target.value
                  if (!id) return
                  setAddedSpecIds((prev) => [...prev, id])
                  navigate('specifications', id)
                }}
              >
                <option value="">Reprendre une spécification du produit (autre mission)…</option>
                {product.specifications
                  .filter((sp) => !scopeSpecIds.has(sp.id))
                  .map((sp) => (
                    <option key={sp.id} value={sp.id}>
                      {sp.code} — {sp.text.length > 90 ? `${sp.text.slice(0, 90)}…` : sp.text}
                    </option>
                  ))}
              </select>
            </div>
          )}
        </section>
      )}

      {pane === null && subTab === 'stories' && (
        <UserStoriesPanel
          specifications={scoped.specifications}
          userStories={scoped.userStories}
          testScenarios={scoped.testScenarios}
          activitiesBySpec={activitiesBySpec}
          tracedByLabels={new Map([...rowsBySpec].map(([specId, rows]) => [specId, rows.map(activityLabel)]))}
          onChange={mergeInScope}
          onNavigate={navigate}
          productId={product.id}
          generationLabel={`Produit « ${product.name} »`}
        />
      )}

      {pane === null && subTab === 'tests' && (
        <TestScenariosPanel
          specifications={scoped.specifications}
          userStories={scoped.userStories}
          testScenarios={scoped.testScenarios}
          onTestScenariosChange={(testScenarios) => mergeInScope({ testScenarios })}
          onNavigate={navigate}
          productId={product.id}
          generationLabel={`Produit « ${product.name} »`}
        />
      )}

    </div>
  )
}

function SpecTile({ label, value, detail, ok }: { label: string; value: string; detail: string; ok: boolean }) {
  return (
    <div className={`scenario-indicator${ok ? ' ok' : ''}`}>
      <span className="scenario-indicator-value">{value}</span>
      <span className="scenario-indicator-label">{label}</span>
      <small>{detail}</small>
    </div>
  )
}

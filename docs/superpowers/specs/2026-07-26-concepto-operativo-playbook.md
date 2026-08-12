# Concepto operativo de Playbook — aplicación que orquesta agentes de punta a punta

**Estado:** proyección explicativa completa; no normativa.

**Nombre:** `Playbook` es un nombre de trabajo. El nombre comercial no está
decidido y no cambia ningún contrato.

**Autoridad:** este documento explica, en lenguaje natural con forma de
pseudocódigo, la arquitectura objetivo D90–D94. Si algo difiere, prevalecen
[el contrato de implementación](architecture-2026-07-23/implementation-contract.md),
[la intención de producto](architecture-2026-07-23/product-intent-and-acceptance.md)
y [el plan target v2](../plans/target-v2/README.md).

## La idea en una frase

Playbook es una aplicación web local que recibe intención humana y usa CLI de
agentes como motores intercambiables. El backend descubre ejecutores
registrados, prepara contexto y workspaces, lanza agentes, limita su autoridad,
observa su trabajo, recupera fallos, verifica resultados, pide revisión
independiente, integra candidatos y conserva evidencia hasta que el humano
acepta el resultado final.

“Orquestar al 100%” significa automatizar el 100% de la coreografía
determinista. No significa dar autoridad total a los agentes. Intención,
preferencias, riesgo, cambios de scope y aceptación final siguen perteneciendo
al humano.

## Forma del producto

```text
human
  ↓ conversación, propuestas y decisiones
frontend web local
  ↓ HTTP/SSE
backend Playbook
  ├─ application operations y autoridad
  ├─ Postgres: estado durable, eventos y receipts
  ├─ worker: jobs, leases, retries y recovery
  ├─ MCP: herramientas acotadas para cada agente
  ├─ Git/worktrees/verify/integración
  └─ AgentExecutionPort
       ├─ OpenCode adapter                 ← v1
       ├─ Codex adapter                    ← futuro, mismo contrato
       ├─ Claude Code adapter              ← futuro, mismo contrato
       └─ cualquier otro harness adapter   ← futuro, mismo contrato
```

La superficie humana final no es una CLI. El frontend evita que el founder
tenga que recordar comandos, lanzar workers, inspeccionar leases o tocar la
base. Los CLI siguen existiendo como providers controlados por el backend.

## El producto expresado como pseudocódigo

```ts
// ---------------------------------------------------------------------------
// 0. Vocabulario único
// ---------------------------------------------------------------------------

type Principal = Human | Agent;
type AuditActor = Human | Agent | System;

type Role =
  | "human-interface"
  | "planner"
  | "refuter"
  | "implementer"
  | "reviewer";

type Authority =
  | "agent-owned"      // el rol puede producir su propio artifact
  | "delegable"        // agent + grant humano vigente
  | "human-required"   // el agent sólo puede preparar una propuesta
  | "system-only";     // sólo coreografía determinista del backend

type Availability = "available" | "unavailable" | "error";
type EffectOutcome = "not-started" | "completed" | "ambiguous";

// Un agent nunca se convierte en human. System es provenance interno, no un
// tercer principal autenticable.


// ---------------------------------------------------------------------------
// 1. Arranque de la aplicación
// ---------------------------------------------------------------------------

const startPlaybook = async () => {
  const config = loadAndValidateInstanceConfig();
  // Única fuente de opiniones operativas: tier, concurrencia, attempts,
  // timeouts y estrategia de integración. Los secretos vienen por referencias
  // de environment; nunca se copian al archivo ni a un prompt.

  const db = await connectPostgres();
  await runMonotonicMigrations(db);

  const operations = buildOperationRegistry();
  const effects = buildEffectRegistry();
  const agentAdapters = buildAgentExecutionRegistry();

  assertHttpAndMcpDeriveFrom(operations);
  assertEveryEffectHasRecovery(effects);
  assertRuntimeConfigurationIsClosed(config, operations, agentAdapters);

  const executors = await getClis(agentAdapters, config);
  publishExecutorHealth(executors);

  await recoverExpiredClaims();
  await probeEffectsInterruptedByPreviousShutdown();
  // Se reconcilia lo viejo antes de reclamar trabajo nuevo. Un restart no
  // duplica un turno de agente, un push Git ni otro efecto externo.

  startSingleWorkerLoop();
  startHttpApi();
  startMcpAdapter();
  startDurableSseStream();

  return ready({ frontendUrl, executors, recoveryHints });
};


// ---------------------------------------------------------------------------
// 2. Descubrir los CLI de agentes disponibles
// ---------------------------------------------------------------------------

type AgentExecutor = {
  adapterId: string;             // identidad estable: por ejemplo "opencode"
  executable: string;            // ruta/config resuelta, no comando improvisado
  version?: string;
  availability: Availability;
  observedAt: string;
  capabilities: {
    createSession: boolean;
    submitTurn: boolean;
    observe: boolean;
    cancel: boolean;
    probeAfterCrash: boolean;
    reconcile: boolean;
    structuredOutput: boolean;
  };
  profiles: ExecutionProfile[];  // perfiles explícitos y habilitados
  evidence: EvidenceRef;
  recovery?: RecoveryAction;
};

const getClis = async (registry, config): Promise<AgentExecutor[]> => {
  // No escanea todo el PATH buscando programas arbitrarios.
  // Pregunta únicamente por adapters que Playbook conoce y puede gobernar.
  const registeredAdapters = registry.listRegisteredAdapters();

  return Promise.all(
    registeredAdapters.map(async (adapter) => {
      const configuredProfiles = config.profilesFor(adapter.id);

      try {
        const receipt = await adapter.verifyProfile({ configuredProfiles });

        return {
          adapterId: adapter.id,
          executable: receipt.resolvedExecutable,
          version: receipt.version,
          availability: "available",
          observedAt: now(),
          capabilities: adapter.contractCapabilities,
          profiles: configuredProfiles.filter(profile => profile.enabled),
          evidence: persistReceipt(receipt),
        };
      } catch (error) {
        return unavailableExecutorSignal({
          adapterId: adapter.id,
          error,
          observedAt: now(),
          recovery: adapter.recoveryFor(error),
        });
      }
    }),
  );
};

// En v1 el único adapter real es OpenCode. "Soportar todos los CLI" no se
// implementa agregando if/else por provider: cada CLI futuro implementa el
// mismo AgentExecutionPort y pasa la misma contract suite.


// ---------------------------------------------------------------------------
// 3. Contrato que debe cumplir cualquier CLI/harness
// ---------------------------------------------------------------------------

interface AgentExecutionPort {
  verifyProfile(input): Promise<ProfileReceipt>;
  prepareRun(runSpec): Promise<PreparedEffect>;
  createSession(prepared): Promise<SessionReceipt>;
  submitTurn(session, prompt, outputSchema): Promise<TurnReceipt>;
  observeRun(session, turn): Promise<RunObservation>;
  cancelRun(session, turn): Promise<CancellationReceipt>;
  probe(effectKey): Promise<EffectProbe>;
  reconcile(probe): Promise<EffectOutcome>;
}

// Playbook confía en receipts y observaciones comprobables, no en que el
// proceso diga en texto libre "terminé". Un provider sin probe suficiente no
// puede fingir idempotencia: queda unavailable/ambiguous con recovery visible.


// ---------------------------------------------------------------------------
// 4. Crear o reanudar un proyecto
// ---------------------------------------------------------------------------

const enterProject = async (humanSession, request) => {
  authenticateHumanSession(humanSession);

  const project = request.projectId
    ? await resumeProject(request.projectId)
    : await createProject({ repository: request.repository });

  const activeIntent = await getActiveIntent(project.id);

  if (!activeIntent) {
    return askHumanForInitialIntent(project.id);
  }

  return showProjectState({
    project,
    activeIntent,
    conversation: await resumeConversation(project.id),
    sprint: await getCurrentSprint(project.id),
    tasks: await getTaskBoard(project.id),
    recoveries: await listApplicableRecoveries(project.id),
  });
};

// Project e intent son durables. Intent es append-only, versionada y activada
// por compare-and-swap. Plan, task, candidate y outcome apuntan siempre a la
// versión exacta que los originó.


// ---------------------------------------------------------------------------
// 5. Conversar con human-interface
// ---------------------------------------------------------------------------

const sendHumanMessage = async (human, project, text) => {
  const conversation = await appendVisibleHumanMessage(project, text);
  const contextPack = await compileContextPack({
    project,
    activeIntent: await getActiveIntent(project.id),
    conversation,
    role: "human-interface",
    allowedOperations: await delegatedOperationsFor(human, project),
  });

  const grant = await createRevocableDelegationGrant({
    humanSession: human.sessionId,
    project: project.id,
    conversation: conversation.id,
    role: "human-interface",
    operationIds: contextPack.allowedOperations,
    expiresAt: boundedExpiry(),
  });

  const reply = await runAgentEffect({
    role: "human-interface",
    contextPack,
    capability: mintMcpCapability(grant),
  });

  await appendVisibleAgentMessage(conversation, reply);
  return reply;
};

// Human-interface aclara, explica, consulta y redacta propuestas. No
// implementa, revisa, integra, opera leases ni usa credenciales humanas.


// ---------------------------------------------------------------------------
// 6. Convertir una sugerencia del agente en una decisión humana real
// ---------------------------------------------------------------------------

const proposeHumanRequiredOperation = async (agent, operationId, payload) => {
  assertOperationAuthority(operationId, "human-required");

  return persistHumanProposal({
    operationId,
    canonicalPayload: canonicalize(payload),
    payloadDigest: digest(payload),
    expectedVersion: loadCurrentVersion(payload.target),
    proposedBy: agent.identity,
    status: "pending",
  });
};

const confirmProposal = async (human, proposalId, exactDigest) => {
  const proposal = await loadProposal(proposalId);

  authenticateHumanSession(human);
  assertStatus(proposal, "pending");
  assertExactDigest(proposal, exactDigest);
  assertExpectedVersionStillCurrent(proposal);

  return transaction(async () => {
    const result = await executeApplicationOperationAsHuman(proposal);
    const receipt = await persistHumanConfirmation(human, proposal, result);
    await markProposalConfirmed(proposal);
    await emitApplicationEvent(receipt);
    return receipt;
  });
};

// Una propuesta stale, alterada o confirmada desde otra sesión falla sin
// escrituras parciales. Nunca existe "aprobá cualquier variante futura".


// ---------------------------------------------------------------------------
// 7. Planificar y refutar antes de implementar
// ---------------------------------------------------------------------------

const createPlanningCycle = async (project) => {
  const intent = await requireActiveIntent(project);

  const plan = await runIndependentRole({
    role: "planner",
    input: exactIntentArtifact(intent),
    outputContract: "planning-cycle-v1",
  });

  const refutation = await runIndependentRole({
    role: "refuter",
    input: immutablePlanArtifact(plan),
    separateAttemptAndSessionFrom: plan.producer,
    outputContract: "planning-cycle-v1/refutation",
  });

  const bundle = await accumulatePlanningBundle({ intent, plan, refutation });
  return proposeHumanRequiredOperation(
    humanInterfaceAgent(),
    "decidePlanningBundle",
    bundle,
  );
};

const materializeAcceptedPlan = async (confirmedBundle) => {
  // Idempotente: el mismo artifact aceptado crea exactamente el mismo sprint
  // y las mismas tasks, o devuelve el receipt anterior.
  return materializeSprintAndTasks(confirmedBundle);
};


// ---------------------------------------------------------------------------
// 8. Elegir automáticamente el próximo trabajo
// ---------------------------------------------------------------------------

const selectNextReadyTask = async (project) => {
  if (await hasActiveDelivery(project)) return none(); // v1: máximo uno

  return transaction(async () => {
    const task = await selectForUpdate({
      project,
      status: "ready",
      dependencies: "all-completed",
      orderBy: ["position ASC", "createdAt ASC", "taskId ASC"],
    });

    if (!task) return none();
    return claimTaskByCompareAndSwap(task, "running");
  });
};

// Reorder cambia position por CAS, por lo que cambia exactamente esta query.
// Retry conserva position, tiene límite y nunca ocupa eternamente el slot.


// ---------------------------------------------------------------------------
// 9. Ejecutar un implementer dentro de un workspace acotado
// ---------------------------------------------------------------------------

const startTaskDelivery = async (task) => {
  const attempt = await createAppendOnlyAttempt(task);
  const workspace = await provisionDurableWorktree({ task, attempt });

  const contextPack = await compileContextPack({
    role: "implementer",
    exactTaskVersion: task.version,
    exactIntentAndPlan: task.lineage,
    requirements: task.requirements,
    allowedWriteSet: task.writeSet,
    previousEvidence: await previousAttempts(task),
  });

  const capability = mintAttemptScopedMcpCapability({
    project: task.projectId,
    role: "implementer",
    attempt: attempt.id,
    operationIds: implementerOperationsOnly(),
    expiresAt: boundedExpiry(),
  });

  return runAgentEffect({
    role: "implementer",
    workspace,
    contextPack,
    capability,
    environment: allowlistedEnvironmentWithoutSharedSecrets(),
  });
};

// El implementer puede usar shell y herramientas dentro de su worktree. No
// puede cambiar scope, escribir shared state, integrar ni ver human/DB/admin
// credentials. V1 detecta escapes y bloquea; no promete sandbox adversarial.


// ---------------------------------------------------------------------------
// 10. Ejecutar cualquier efecto externo sin duplicarlo tras un crash
// ---------------------------------------------------------------------------

const runExternalEffect = async (kind, input) => {
  const definition = effectRegistry.require(kind);
  const effectKey = definition.stableEffectKey(input);

  const prepared = await persistPreparedInput(effectKey, input);

  try {
    const providerReceipt = await definition.invoke(prepared);
    const probe = await definition.probe(effectKey, providerReceipt);

    if (probe.outcome === "completed") {
      return persistCompletionReceipt(effectKey, probe.evidence);
    }

    if (probe.outcome === "not-started") {
      return scheduleBoundedRetryFromConfig(effectKey);
    }

    return blockAsAmbiguous(effectKey, probe.evidence, definition.recovery);
  } catch (processCrashedOrProviderUnavailable) {
    // Al reiniciar, nunca se invoca de nuevo primero. Se hace probe/reconcile.
    return markNeedsProbe(effectKey);
  }
};


// ---------------------------------------------------------------------------
// 11. Observar al agente y formar un candidate
// ---------------------------------------------------------------------------

const observeImplementer = async (attempt) => {
  const observation = await observeUntilTerminalOrTimeout(attempt);

  if (observation.providerUnavailable) {
    return exposeUnavailableWithSourceTimeAndRecovery(observation);
  }

  if (observation.noObservableProgress) {
    return cancelProbeAndReconcile(attempt);
  }

  if (!matchesDeclaredOutputSchema(observation.output)) {
    return failAttemptWithEvidence(attempt, "invalid-structured-output");
  }

  assertNoWritesOutsideDeclaredWriteSet(attempt.workspace);
  assertWorkspaceHasNoUnresolvedEscape(attempt.workspace);

  return createImmutableCandidate({
    taskVersion: attempt.taskVersion,
    intentAndPlan: attempt.lineage,
    baseSha: attempt.baseSha,
    expectedTargetSha: attempt.expectedTargetSha,
    candidateSha: gitHead(attempt.workspace),
    diffDigest: digest(gitDiff(attempt.workspace)),
    workspace: attempt.workspace.ref,
    producerAttempt: attempt.id,
  });
};


// ---------------------------------------------------------------------------
// 12. Verificar y revisar de manera independiente
// ---------------------------------------------------------------------------

const assessCandidate = async (candidate) => {
  const verification = await verifyExactShaInCleanEnvironment(
    candidate.candidateSha,
  );

  if (!verification.green) {
    return retryImplementationWithBoundedEvidence(candidate, verification);
  }

  const review = await runIndependentRole({
    role: "reviewer",
    input: exactCandidateArtifact(candidate, verification),
    separateAttemptAndSessionFrom: candidate.producerAttempt,
    readOnly: true,
  });

  assertReviewerIsNotCandidateProducer(review, candidate);

  switch (review.verdict) {
    case "approved":
      return enqueueCandidateIntegration(candidate, review, verification);
    case "changes-requested":
      return retryImplementationWithBoundedEvidence(candidate, review);
    case "rejected":
      return blockTaskWithReplanOrAbandonProposal(candidate.taskId, review);
  }
};

// Verify failure o changes-requested crean un attempt nuevo y preservan toda
// la historia. Al agotar el límite configurado, la task queda blocked y libera
// el slot. No hay loops infinitos ni relanzamiento manual del agente.


// ---------------------------------------------------------------------------
// 13. Integrar el candidate y completar la task son dos hechos distintos
// ---------------------------------------------------------------------------

const integrateApprovedCandidate = async (candidate) => {
  assertIntegrationGate({
    candidateIsCurrent: true,
    reviewerIsIndependent: true,
    verdict: "approved",
    immediateCleanVerifyAgainstExactSha: true,
    targetEqualsExpectedSha: true,
    workspaceIsClean: true,
  });

  const integration = await integrateCandidateFastForwardOnly({
    candidateId: candidate.id,
    expectedTargetSha: candidate.expectedTargetSha,
  });

  switch (integration.outcome) {
    case "integrated":
    case "already-integrated":
      // Este boundary es durable. Si el proceso cae después de Git, el
      // restart reanuda sólo completion; nunca vuelve a tocar Git.
      return completeTaskFromCompatibleReceipt(
        candidate.taskId,
        integration.receiptId,
      );
    case "target-moved":
      return requireNewCandidateVerifyAndReview(candidate);
    case "rejected":
      return blockWithAdmissionEvidence(candidate, integration);
    case "ambiguous":
      return blockUntilGitProbeAndReconcile(candidate, integration);
  }
};

// V1 nunca hace merge, squash, rebase, force ni resolución automática de
// conflictos. La UI distingue Verificando → Integrando → Integrado →
// Completado porque cada estado tiene evidencia y recovery diferentes.


// ---------------------------------------------------------------------------
// 14. Continuar el sprint sin dead ends
// ---------------------------------------------------------------------------

const afterTaskTerminalTransition = async (task) => {
  if (task.status === "completed") {
    await unlockDependentsWhosePrerequisitesCompleted(task);
  }

  if (task.status === "blocked") {
    releaseDeliverySlot(task);
    exposeOnlyApplicableActions(task, ["replan", "abandon"]);
  }

  const next = await selectNextReadyTask(task.projectId);
  if (next) await startTaskDelivery(next);

  if (await everySprintTaskIs("completed | cancelled | abandoned")) {
    await produceSprintOutcome();
  }
};

const abandonBlockedTask = async (confirmedExactProposal) => {
  // Conserva attempts, candidates, reviews y fallos. Abandoned es una
  // desviación explícita en el outcome, nunca se presenta como success.
  return transitionByCas("blocked", "abandoned", confirmedExactProposal);
};


// ---------------------------------------------------------------------------
// 15. Aceptación final del resultado por el humano
// ---------------------------------------------------------------------------

const produceSprintOutcome = async (sprint) => {
  const artifact = persistImmutableArtifact("sprint-outcome-v1", {
    exactIntentAndPlan: sprint.lineage,
    tasksAndTerminalStates: sprint.tasks,
    candidates: sprint.candidates,
    reviews: sprint.reviews,
    verifications: sprint.verifications,
    integrationReceipts: sprint.integrationReceipts,
    deviationsAndResidualRisks: deriveDeviations(sprint),
    humanAttentionAndQualityMetrics: deriveMetrics(sprint),
  });

  await transitionSprintByCas("active", "awaiting-acceptance");
  return createExactProposal("accept-sprint-outcome", artifact.digest);
};

const decideSprintOutcome = async (human, proposal, decision) => {
  assertExactDigestAndVersion(proposal);

  if (decision === "accept") {
    return transitionSprintByCas("awaiting-acceptance", "accepted");
  }

  // Pedir cambios no revierte Git, no borra candidates y no reabre tasks.
  await transitionSprintByCas("awaiting-acceptance", "changes-requested");
  return requestCorrectivePlanningCycle({ basedOn: proposal.artifact });
};


// ---------------------------------------------------------------------------
// 16. Cambios humanos de scope durante el trabajo
// ---------------------------------------------------------------------------

const changeScope = async (human, command) => {
  const proposal = await proposeScopeAmendment({
    command, // add, remove-unstarted, reorder, pause, resume, replan, abandon
    activeIntentVersion: exactActiveIntentVersion(),
    decidedPlanVersion: exactPlanVersion(),
    affectedTaskVersions: exactAffectedTaskVersions(command),
  });

  return waitForExactHumanConfirmation(proposal);
};

// Remove sólo cancela planned/ready/paused. Una task ya iniciada no se borra
// como si nunca hubiera existido. Preferencias de producto cambian intent; no
// se esconden en un settings blob genérico.


// ---------------------------------------------------------------------------
// 17. Recovery total y honesto
// ---------------------------------------------------------------------------

const recover = async (state) => {
  switch (state.kind) {
    case "agent-effect-not-started": return offer("retrySafeAgentStep");
    case "agent-effect-completed": return persistObservedReceipt(state);
    case "agent-effect-ambiguous": return offer("inspect/reconcile");
    case "provider-unavailable": return offer("recoverUnavailableProvider");
    case "attempt-running": return offer("cancelAttempt");
    case "workspace-unresolved": return offer("preserveWorkspace");
    case "target-moved": return offer("replanTargetMoved");
    case "integrated-not-completed": return offer("resumeTaskCompletion");
    case "attempts-exhausted": return offer("replan | abandon");
    case "review-rejected": return offer("replan | abandon");
    default: return typedGap("No recovery registered for state");
  }
};

// No existe un botón force genérico ni una instrucción "arreglalo en DB".
// Cada estado fallido, stale, blocked o ambiguo tiene una salida tipada,
// acotada y no destructiva; si falta, es un gap de producto.


// ---------------------------------------------------------------------------
// 18. Estado visible y evidencia
// ---------------------------------------------------------------------------

type Signal<T> = {
  value?: T;
  source: "database" | "git" | "verify" | "provider" | "agent-report";
  observedAt: string;
  freshness: "fresh" | "stale" | "unknown";
  status: "available" | "unavailable" | "error";
  evidence?: EvidenceRef;
};

const publishState = async (project) => ({
  events: resumeSseFromLastEventId(),
  jobs: deriveSignalsFromAuthoritativeState(project),
  files: deriveFromGitNotAgentClaims(project),
  verification: deriveFromVerificationReceipts(project),
  costs: providerReportedCostOrUnknown(project),
  checks: scmAdapterReceiptOrUnavailable(project),
});

// Ausente no significa cero; provider caído no significa failed; output del
// agente no reemplaza hechos de Git, verify o DB. SSE reanuda por secuencia
// durable y no crea un segundo estado paralelo en el frontend.


// ---------------------------------------------------------------------------
// 19. Backup y restore
// ---------------------------------------------------------------------------

const backup = async () => {
  const dump = await pgDumpCustomFormat();
  const encrypted = encryptClientSideAes256Gcm(dump);
  const uploaded = await uploadToConfiguredS3Adapter(encrypted);
  const observed = await readAfterWrite(uploaded.location);
  return persistBackupReceipt(manifestAndDigest(observed));
};

const rehearseRestore = async (backupReceipt) => {
  stopBackendWrites();
  const temporaryDb = await restoreIntoTemporaryPostgres(backupReceipt);
  await validateRestoredAuthorityAndState(temporaryDb);
  return produceRestoreRehearsalReceipt(temporaryDb);
};


// ---------------------------------------------------------------------------
// 20. Loop autónomo completo
// ---------------------------------------------------------------------------

const autonomousLoop = async () => {
  while (systemIsRunning) {
    await recoverExpiredClaimsAndInterruptedEffects();

    const durableJobStep = await claimNextEligibleStepByCasAndLease();

    if (durableJobStep) {
      await executeAccordingToRegistry(durableJobStep);
      await persistEventsReceiptsAndNextTransition(durableJobStep);
      continue;
    }

    const readyTask = await selectNextReadyTask(currentProject());
    if (readyTask) {
      await startTaskDelivery(readyTask);
      continue;
    }

    await waitForDatabaseNotificationOrBoundedPoll();
  }
};
```

## Recorrido visible completo

```text
1. El humano abre la web local.
2. Crea o reanuda un proyecto y expresa su intención.
3. Human-interface recupera contexto y conversa sin pedir repetir lo ya durable.
4. Planner propone un plan.
5. Refuter intenta falsarlo en una sesión independiente.
6. El humano acepta, rechaza o enmienda el bundle exacto.
7. Backend materializa sprint y tasks de forma idempotente.
8. Worker elige la primera task ready por el orden total configurado.
9. Backend crea worktree, contexto y capability; lanza implementer.
10. OpenCode ejecuta el agente y Playbook observa/probea el turno.
11. Backend valida write-set/output y crea un candidate inmutable.
12. Verify corre sobre el SHA exacto.
13. Reviewer independiente juzga el mismo candidate sin editarlo.
14. Si pide cambios, se crea un attempt nuevo y acotado automáticamente.
15. Si aprueba, Candidate Integration hace fast-forward con CAS.
16. Un receipt Git permite completar la task en un paso durable separado.
17. Se desbloquean dependencias y el worker sigue con la próxima task.
18. Tasks bloqueadas liberan el slot y ofrecen replan o abandon.
19. Al terminar el sprint se genera un outcome con evidencia y desviaciones.
20. El humano acepta o pide corrección sobre el digest exacto del outcome.
```

## Qué ve el humano

- conversación persistente con human-interface;
- intención, plan y diffs por versión;
- refutaciones y riesgos abiertos;
- inbox de propuestas que requieren decisión;
- board de sprint/tasks con add, reorder, pause, resume, replan y abandon;
- agente/rol/attempt que está trabajando y salud del provider;
- candidate, diff digest, verify y review exactos;
- estados `Verificando`, `Integrando`, `Integrado` y `Completado`;
- señales con fuente, hora, freshness y disponibilidad;
- recovery válido para el estado actual, nunca comandos manuales ocultos;
- outcome final, desviaciones, riesgos y human-attention metrics.

## Qué hace el backend sin pedir atención humana

- validar configuración, schemas, authority y adapters al arrancar;
- descubrir y probar los CLI registrados;
- seleccionar roles y profiles permitidos;
- compilar contexto bounded y digested;
- crear sessions, attempts, capabilities y worktrees;
- lanzar, observar, cancelar, probar y reconciliar agentes;
- renovar leases, recuperar restarts y aplicar retries acotados;
- validar structured output y write-set;
- ejecutar verify y review independiente;
- seleccionar la siguiente task y desbloquear dependencias;
- integrar por fast-forward CAS y completar por receipt;
- derivar signals, métricas y sprint outcome;
- preservar evidencia y ofrecer recovery tipado;
- ejecutar backup y rehearsal.

## Qué nunca se delega silenciosamente a un agente

- aceptar o cambiar intent, scope, prioridad, preferencias o riesgo;
- confirmar un plan o el outcome final;
- claims, leases, retries y lifecycle;
- escribir Postgres directamente;
- decidir que un proceso o un provider “seguro terminó”;
- verificar su propio trabajo como evidencia autoritativa;
- revisar su propio candidate;
- integrar, completar o limpiar workspaces;
- reutilizar una aprobación para otro digest, versión o SHA.

## Fallos que el diseño debe sobrevivir

| Escenario | Resultado esperado |
|---|---|
| CLI no instalado o mal configurado | `unavailable` + evidencia + recovery; no arranca trabajo incompatible |
| Provider cae antes de aceptar el turno | probe `not-started`; retry acotado elegible |
| Crash después de que provider aceptó | probe/reconcile por IDs; nunca duplica el turno |
| Agent deja de progresar | cancel + probe + estado terminal o ambiguous |
| Output inválido o write-set violado | attempt fallido con evidencia; ningún candidate admitido |
| Verify falla | nuevo attempt automático hasta el límite |
| Reviewer pide cambios | nuevo attempt con feedback previo en contexto |
| Reviewer rechaza o se agotan attempts | task blocked; otras ready continúan; replan/abandon exacto |
| Confirmación humana stale | `409`; cero escrituras parciales |
| Target Git avanzó | `target-moved`; candidate, verify y review nuevos |
| Crash después de integrar | resume sólo `completeTask`; no vuelve a integrar |
| Resultado Git ambiguo | bloquea, probea y reconcilia; nunca force/retry ciego |
| SSE se desconecta | reanuda desde `Last-Event-ID` sin duplicar estado |
| Sprint contiene una task abandonada | outcome posible, desviación visible, nunca éxito fingido |
| Backup subió pero no puede leerse/restaurarse | no se declara operativo |

## Límites deliberados de v1

- OpenCode es el único adapter implementado; los demás son extensiones futuras.
- Un solo delivery activo por repositorio.
- Un solo planner, refuter y reviewer por ciclo.
- Aislamiento operativo con detección de escape, no sandbox adversarial.
- Integración fast-forward-only; no merge, squash ni rebase automático.
- Sin multi-user remoto, learning, policy engine general ni notifications.
- Sin CLI operacional, daemon, SQLite, packet, dispatch o promotion target.

## Trazabilidad

| Bloque conceptual | Autoridad principal |
|---|---|
| arranque, storage y SSE | `REQ-002`, `REQ-003`, `REQ-006`, `REQ-010` |
| descubrimiento/ejecución de CLI | `REQ-013`, PKG-103 |
| operation registry y MCP | `REQ-007`, `REQ-008`, `REQ-009`, `REQ-014` |
| conversación y human-interface | `REQ-012`, `REQ-015` |
| planning/refutation/decisión | `REQ-017`–`REQ-020` |
| scheduling, implementer y candidate | `REQ-021`–`REQ-024`, `REQ-036`, `REQ-039` |
| integración y completion | `REQ-025`, `REQ-026` |
| signals, recovery y scope | `REQ-027`–`REQ-029`, `REQ-035`, `REQ-040` |
| backup, complejidad y aceptación | `REQ-030`–`REQ-034`, `REQ-038` |

Este documento no agrega requisitos ni implementation packages. Su función es
hacer visible el sistema entero en una sola lectura; la cobertura ejecutable
continúa viviendo en los packages y vistas generadas de `target-v2`.

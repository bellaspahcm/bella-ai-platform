'use client';

import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { PremiumSelect } from '@/components/ui/PremiumSelect';
import { ProductionMaterialIssuePanel } from './ProductionMaterialIssuePanel';
import type { ProductionExecutionSnapshot } from '@/products/bella-interior/domain/production-execution.types';

const primaryBtn =
  'inline-flex items-center justify-center rounded-xl bg-[#1E6B43] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#175535] disabled:opacity-40 transition-colors cursor-pointer disabled:cursor-not-allowed';
const secondaryBtn =
  'inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition-colors cursor-pointer disabled:cursor-not-allowed dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200';
const inputCls =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#1E6B43] focus:outline-none focus:ring-1 focus:ring-[#1E6B43] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

const DEFAULT_STAGES = [
  { code: 'cutting_cnc', name: 'Gia công' },
  { code: 'pre_assembly', name: 'Lắp ráp' },
  { code: 'workshop_qc', name: 'KCS' },
] as const;

const initialOperationsText = DEFAULT_STAGES.map((stage) => `${stage.code}|${stage.name}`).join('\n');

const STATE_LABELS: Record<string, string> = {
  planned: 'Chờ làm',
  ready: 'Sẵn sàng',
  in_progress: 'Đang làm',
  completed: 'Đã xong',
  blocked: 'Đang vướng',
};

const ERROR_LABELS: Record<string, string> = {
  MATERIAL_AND_CATALOG_REQUIRED: 'Vật tư chưa đăng ký vào danh mục kho cho lệnh này. Hãy chạy Bước 1 (Chuẩn bị danh mục kho).',
  MATERIAL_ISSUE_FAILED: 'Không thể xuất vật tư. Kiểm tra số lượng còn giữ trong kho.',
  PERSISTED_MATERIAL_ISSUE_REQUIRED: 'Cần có bằng chứng xuất vật tư (Bước 2) trước khi ghi nhận sản lượng.',
  EXECUTION_TARGET_OR_MATERIAL_MISMATCH: 'Số lượng sản lượng vượt mục tiêu lệnh hoặc không khớp vật tư đã xuất.',
  WORKSHOP_QC_DECISION_REQUIRED: 'Cần lưu kết quả KCS ở Bước 4 trước khi hoàn thành công đoạn KCS.',
  PRIOR_STAGE_REQUIRED: 'Cần hoàn thành công đoạn trước đó trước khi bắt đầu bước này.',
  STORED_PROJECT_QC_EVIDENCE_REQUIRED: 'Cần chọn ảnh hoặc biên bản kiểm định đã lưu từ trang QC & bàn giao.',
  ROUTING_QUALITY_OR_RECEIPT_QUANTITY_NOT_READY: 'Cần hoàn thành hết các công đoạn và KCS trước khi nhập kho thành phẩm.',
  CATALOG_REQUIRED: 'Cần chuẩn bị danh mục kho cho lệnh trước khi nhập kho.',
  FINISHED_GOODS_RECEIPT_FAILED: 'Không thể ghi nhận nhập kho thành phẩm. Kiểm tra lại số lượng và mã lô.',
  INTERIOR_EXECUTION_DENIED: 'Tài khoản không có quyền thực hiện thao tác này.',
};

type StepNumber = 1 | 2 | 3 | 4 | 5;
type ModalTab = 'execute' | 'history';

function formatApiError(raw: string): string {
  if (ERROR_LABELS[raw]) return ERROR_LABELS[raw];
  if (raw.includes('finished goods receipt evidence')) {
    return 'Cần hoàn tất Bước 5 (Nhập kho thành phẩm) trước khi đóng lệnh.';
  }
  return raw;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function ProductionExecutionPanel({
  projectId,
  orderId,
  onChanged,
  refreshToken,
  auditTrail,
}: {
  projectId: string;
  orderId: string;
  onChanged(): void;
  refreshToken?: object;
  auditTrail?: ReactNode;
}) {
  const [data, setData] = useState<ProductionExecutionSnapshot | null>(null);
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Modal tab & step navigation
  const [modalTab, setModalTab] = useState<ModalTab>('execute');
  const [selectedStep, setSelectedStep] = useState<StepNumber | null>(null);

  // Step 1: Routing customization
  const [customRoutingOpen, setCustomRoutingOpen] = useState(false);
  const [operationsText, setOperationsText] = useState(initialOperationsText);

  // Step 2: Material issue
  const [requirement, setRequirement] = useState('');
  const [issueQuantity, setIssueQuantity] = useState('');
  const [issueMoreOpen, setIssueMoreOpen] = useState(false);

  // Step 3: Output & stages
  const [movement, setMovement] = useState('');
  const [actual, setActual] = useState('');
  const [accepted, setAccepted] = useState('');
  const [rejected, setRejected] = useState('0');
  const [scrap, setScrap] = useState('0');
  const [showDefectFields, setShowDefectFields] = useState(false);
  const [showMoreOutput, setShowMoreOutput] = useState(false);
  const [blockingStageId, setBlockingStageId] = useState<string | null>(null);
  const [stageReason, setStageReason] = useState('');

  // Step 4: Quality (KCS)
  const [qualityExecution, setQualityExecution] = useState('');
  const [qualitySource, setQualitySource] = useState('accepted');
  const [disposition, setDisposition] = useState('accepted');
  const [qualityQuantity, setQualityQuantity] = useState('');
  const [qualityReason, setQualityReason] = useState('');
  const [qualityEvidence, setQualityEvidence] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [showAdvancedQc, setShowAdvancedQc] = useState(false);

  // Step 5: Receipt
  const [receiptAccepted, setReceiptAccepted] = useState('');
  const [receiptRejected, setReceiptRejected] = useState('0');
  const [lot, setLot] = useState('');

  const running = useRef(false);
  const keys = useRef<Record<string, string>>({});
  const loadedScope = useRef('');
  const lastVersion = useRef(version);

  useEffect(() => {
    const controller = new AbortController();
    const scopeKey = `${projectId}:${orderId}`;
    const isInitialLoad = loadedScope.current !== scopeKey;
    const isManualRefresh = lastVersion.current !== version;
    lastVersion.current = version;
    if (isInitialLoad) setLoading(true);
    if (isInitialLoad || isManualRefresh) setError('');
    void (async () => {
      try {
        const response = await fetch(
          `/api/interior/production/execution?projectId=${encodeURIComponent(projectId)}&orderId=${encodeURIComponent(orderId)}`,
          { cache: 'no-store', signal: controller.signal }
        );
        const result = await response.json();
        if (!response.ok || result.success !== true || !result.data?.order || !Array.isArray(result.data.operations)) {
          throw new Error(result.error || 'Không tải được hồ sơ thực hiện lệnh.');
        }
        if (!controller.signal.aborted) {
          loadedScope.current = scopeKey;
          setData(result.data);
        }
      } catch (value) {
        if (!controller.signal.aborted) {
          if (isInitialLoad) setData(null);
          setError(value instanceof Error ? formatApiError(value.message) : 'Không tải được hồ sơ lệnh.');
        }
      } finally {
        if (!controller.signal.aborted && isInitialLoad) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [projectId, orderId, version, refreshToken]);

  async function postAction(action: string, values: Record<string, unknown> = {}): Promise<unknown> {
    const signature = JSON.stringify({ action, ...values });
    keys.current[signature] ??= crypto.randomUUID();
    const response = await fetch('/api/interior/production/execution', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId, orderId, action, commandId: keys.current[signature], ...values }),
    });
    const result = await response.json();
    if (!response.ok || result.success !== true) {
      throw new Error(result.error || 'Chưa lưu được thao tác.');
    }
    delete keys.current[signature];
    return result.result;
  }

  async function runSequence(
    steps: Array<() => Promise<void>>,
    successMessage = 'Đã lưu và xác nhận thao tác.'
  ) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      for (const step of steps) {
        await step();
      }
      setNotice(successMessage);
      setSelectedStep(null);
      setVersion((value) => value + 1);
      onChanged();
    } catch (value) {
      setError(value instanceof Error ? formatApiError(value.message) : 'Chưa lưu được thao tác.');
      setVersion((value) => value + 1);
      onChanged();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  if (loading) {
    return <p className="py-6 text-center text-xs text-slate-500">Đang tải hồ sơ thực hiện lệnh…</p>;
  }
  if (!data) {
    return (
      <section className="space-y-2 py-2">
        <p role="alert" className="text-xs text-red-600">
          {error || 'Chưa có hồ sơ lệnh.'}
        </p>
        <button type="button" className={primaryBtn} onClick={() => setVersion((value) => value + 1)}>
          Tải lại
        </button>
      </section>
    );
  }

  const closed = ['completed', 'cancelled'].includes(data.order.status);
  const disabled = busy || closed;

  // Derived collections & lookup maps
  const catalogIds = new Set(data.catalog.map((sku) => sku.id));
  const needsCatalogPrep =
    !data.warehouseId ||
    !catalogIds.has(data.order.finishedGoodItemId) ||
    data.requirements.some((item) => !catalogIds.has(item.componentItemId));

  const operationMeta = new Map(
    data.routing.flatMap((revision) =>
      revision.operations.map((item) => [item.id, { name: item.operationName, code: item.operationCode, sequence: item.sequence, required: item.required }] as const)
    )
  );
  const sortedOperations = [...data.operations].sort(
    (a, b) => (operationMeta.get(a.routingOperationId)?.sequence ?? 999) - (operationMeta.get(b.routingOperationId)?.sequence ?? 999)
  );

  const executions = data.executions.map((item) => ({
    value: item.id,
    label: `${new Date(item.recordedAt).toLocaleString('vi-VN')} · ${item.actualQuantity} ${item.uom}`,
  }));
  const selectedExecution = qualityExecution || executions[0]?.value || '';

  const requirements = data.requirements.map((item) => {
    const sku = data.catalog.find((entry) => entry.id === item.componentItemId);
    return {
      value: item.id,
      label: sku ? `${sku.description} (${item.requiredQuantity} ${sku.uom})` : item.componentItemId,
    };
  });
  const selectedRequirementId = requirement || requirements[0]?.value || '';
  const selectedRequirementObj = data.requirements.find((item) => item.id === selectedRequirementId) ?? null;

  const issues = data.evidence.issues.flatMap((issue) =>
    issue.lines.map((item) => ({
      value: item.movement.id,
      label: `${data.catalog.find((sku) => sku.id === item.itemId)?.description || 'Vật tư'} · ${item.quantity}`,
    }))
  );
  const selectedMovement = movement || issues[0]?.value || '';

  // Compute smart defaults
  const issuedForSelectedReq = selectedRequirementObj
    ? data.evidence.issues
        .flatMap((issue) => issue.lines)
        .filter((line) => line.itemId === selectedRequirementObj.componentItemId)
        .reduce((sum, line) => sum + line.quantity, 0)
    : 0;
  const remainingForSelectedReq = selectedRequirementObj
    ? Math.max(0, Number((selectedRequirementObj.requiredQuantity - issuedForSelectedReq).toFixed(6)))
    : 0;
  const effectiveIssueQty = issueQuantity !== '' ? issueQuantity : remainingForSelectedReq > 0 ? String(remainingForSelectedReq) : '';

  const totalActualRecorded = data.executions.reduce((sum, item) => sum + item.actualQuantity, 0);
  const remainingTarget = Math.max(0, Number((data.order.targetQuantity - totalActualRecorded).toFixed(6)));
  const effectiveAccepted = accepted !== '' ? accepted : String(remainingTarget > 0 ? remainingTarget : data.order.targetQuantity);
  const effectiveRejected = showDefectFields ? rejected : '0';
  const effectiveScrap = showDefectFields ? scrap : '0';
  const computedActual = showDefectFields
    ? actual !== ''
      ? actual
      : String(Number(effectiveAccepted || 0) + Number(effectiveRejected || 0) + Number(effectiveScrap || 0))
    : effectiveAccepted;

  const totalAcceptedQty =
    data.executions.reduce((sum, item) => sum + item.acceptedQuantity, 0) +
    data.quality
      .filter((item) => item.sourceQuantityType === 'rejected' && item.disposition === 'conditional_accept')
      .reduce((sum, item) => sum + item.acceptedOutputQuantity, 0);
  const totalQcAcceptedQty = data.quality.reduce((sum, item) => sum + item.acceptedOutputQuantity, 0);
  const remainingQcQty = Math.max(0, Number((totalAcceptedQty - totalQcAcceptedQty).toFixed(6)));
  const effectiveQcQty = qualityQuantity !== '' ? qualityQuantity : String(remainingQcQty > 0 ? remainingQcQty : data.order.targetQuantity);

  const totalReceivedQty = data.evidence.receipts.flatMap((item) => item.lines).reduce((sum, item) => sum + item.quantity, 0);
  const remainingReceiptQty = Math.max(0, Number((totalAcceptedQty - totalReceivedQty).toFixed(6)));
  const effectiveReceiptAccepted =
    receiptAccepted !== '' ? receiptAccepted : String(remainingReceiptQty > 0 ? remainingReceiptQty : data.order.targetQuantity);
  const defaultLot = `LOT-${data.order.orderNumber.replace(/[^A-Za-z0-9]/g, '').slice(-8).toUpperCase()}`;
  const effectiveLot = lot !== '' ? lot : defaultLot;

  // Step completion states
  const step1Done = !needsCatalogPrep && data.operations.length > 0;
  const step2Done = data.evidence.issues.length > 0;
  const nonQcOperations = data.operations.filter((op) => operationMeta.get(op.routingOperationId)?.code !== 'workshop_qc');
  const qcOperations = data.operations.filter((op) => operationMeta.get(op.routingOperationId)?.code === 'workshop_qc');
  const allNonQcDone = data.operations.length > 0 && nonQcOperations.every((op) => op.status === 'completed');
  const step3Done = data.executions.length > 0 && allNonQcDone;
  const qcDecisionRecorded = totalAcceptedQty > 0 && totalQcAcceptedQty >= totalAcceptedQty;
  const allQcOpsDone = qcOperations.every((op) => op.status === 'completed');
  const step4Done = qcDecisionRecorded && allQcOpsDone;
  const hasReceipt = totalReceivedQty > 0;
  const step5Done = data.order.status === 'completed';

  const autoStep: StepNumber = !step1Done
    ? 1
    : !step2Done
      ? 2
      : !step3Done
        ? 3
        : !step4Done
          ? 4
          : 5;
  const activeStep: StepNumber = closed ? 5 : selectedStep ?? autoStep;

  const stepperItems: Array<{ num: StepNumber; label: string; done: boolean }> = [
    { num: 1, label: 'Quy trình', done: step1Done },
    { num: 2, label: 'Vật tư', done: step2Done },
    { num: 3, label: 'Gia công & Lắp ráp', done: step3Done },
    { num: 4, label: 'KCS', done: step4Done },
    { num: 5, label: 'Nhập kho', done: step5Done },
  ];

  // Quick action handlers (1-click sequences over existing canonical actions)
  function handleOneClickSetupRouting() {
    const parsedOps = operationsText
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => {
        const [code, ...name] = line.split('|');
        return { code: code.trim(), name: name.join('|').trim() };
      });
    const steps: Array<() => Promise<void>> = [];
    if (needsCatalogPrep) {
      steps.push(async () => {
        await postAction('prepare_catalog');
      });
    }
    const existingApproved = data?.routing.find((r) => r.status === 'approved');
    const existingDraft = data?.routing.find((r) => r.status === 'draft');
    if (existingApproved) {
      if (data && !data.operations.length) {
        steps.push(async () => {
          await postAction('apply_routing', { routingId: existingApproved.id });
        });
      }
    } else if (existingDraft) {
      if (data?.permissions.canApproveRouting) {
        steps.push(async () => {
          await postAction('approve_routing', { routingId: existingDraft.id });
        });
        steps.push(async () => {
          await postAction('apply_routing', { routingId: existingDraft.id });
        });
      }
    } else {
      steps.push(async () => {
        const created = await postAction('create_routing', { operations: parsedOps });
        const createdId = asRecord(asRecord(created)?.value)?.id;
        if (typeof createdId === 'string' && data?.permissions.canApproveRouting) {
          await postAction('approve_routing', { routingId: createdId });
          await postAction('apply_routing', { routingId: createdId });
        }
      });
    }
    void runSequence(steps, 'Đã thiết lập xong quy trình và danh mục kho cho lệnh.');
  }

  function handleStartStage(operationId: string, currentStatus: string) {
    const steps: Array<() => Promise<void>> = [];
    if (currentStatus === 'planned' || currentStatus === 'blocked') {
      steps.push(async () => {
        await postAction('stage', { operationId, status: 'ready' });
      });
    }
    steps.push(async () => {
      await postAction('stage', { operationId, status: 'in_progress' });
    });
    void runSequence(steps, 'Đã bắt đầu công đoạn.');
  }

  function handleCompleteStage(operationId: string, currentStatus: string, isQcStage: boolean) {
    if (isQcStage && !qcDecisionRecorded) {
      setSelectedStep(4);
      return;
    }
    if (!selectedExecution) {
      setError('Hãy xác nhận sản lượng ở phía trên trước khi đánh dấu hoàn thành công đoạn.');
      return;
    }
    const steps: Array<() => Promise<void>> = [];
    if (currentStatus === 'planned' || currentStatus === 'blocked') {
      steps.push(async () => {
        await postAction('stage', { operationId, status: 'ready' });
      });
    }
    if (currentStatus !== 'in_progress') {
      steps.push(async () => {
        await postAction('stage', { operationId, status: 'in_progress' });
      });
    }
    steps.push(async () => {
      await postAction('stage', {
        operationId,
        status: 'completed',
        executionId: selectedExecution,
        quantity: data?.order.targetQuantity ?? 1,
      });
    });
    void runSequence(steps, 'Đã hoàn thành công đoạn.');
  }

  function handleSaveQc() {
    const steps: Array<() => Promise<void>> = [
      async () => {
        await postAction('quality', {
          executionId: selectedExecution,
          source: showAdvancedQc ? qualitySource : 'accepted',
          disposition: showAdvancedQc ? disposition : 'accepted',
          quantity: Number(effectiveQcQty),
          reason: qualityReason.trim() || 'Đạt tiêu chuẩn KCS xưởng',
          evidenceReference: qualityEvidence,
          confirmed,
        });
      },
    ];
    // Auto-complete any open workshop_qc stage after KCS passes
    if (!showAdvancedQc || disposition === 'accepted') {
      for (const qcOp of qcOperations) {
        if (qcOp.status !== 'completed' && selectedExecution) {
          steps.push(async () => {
            if (qcOp.status === 'planned' || qcOp.status === 'blocked') {
              await postAction('stage', { operationId: qcOp.id, status: 'ready' });
            }
            if (qcOp.status !== 'in_progress') {
              await postAction('stage', { operationId: qcOp.id, status: 'in_progress' });
            }
            await postAction('stage', {
              operationId: qcOp.id,
              status: 'completed',
              executionId: selectedExecution,
              quantity: data?.order.targetQuantity ?? 1,
            });
          });
        }
      }
    }
    void runSequence(steps, 'Đã lưu kết quả KCS xưởng.');
  }

  return (
    <section className="space-y-4 text-xs">
      {/* Top 2-Tab Bar + Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700">
        <div className="flex items-center gap-5" role="tablist">
          {(
            [
              ['execute', 'Thực hiện lệnh'],
              ['history', 'Lịch sử & Hồ sơ'],
            ] as const
          ).map(([id, label]) => {
            const active = modalTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setModalTab(id)}
                className={`relative pb-2.5 text-sm transition-colors cursor-pointer ${
                  active ? 'font-semibold text-slate-900 dark:text-white' : 'font-medium text-slate-500 hover:text-slate-700'
                }`}
              >
                {label}
                {active && <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-[#1E6B43]" />}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 pb-2">
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
            Mục tiêu: {data.order.targetQuantity} {data.order.uom}
          </span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              data.order.status === 'completed'
                ? 'bg-emerald-50 text-emerald-700'
                : data.order.status === 'in_progress'
                  ? 'bg-blue-50 text-blue-700'
                  : 'bg-amber-50 text-amber-800'
            }`}
          >
            {data.order.status === 'completed'
              ? 'Đã hoàn thành'
              : data.order.status === 'in_progress'
                ? 'Đang sản xuất'
                : data.order.status === 'cancelled'
                  ? 'Đã hủy'
                  : 'Đã phát lệnh'}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => setVersion((value) => value + 1)}
            className="text-[11px] font-medium text-slate-500 underline hover:text-slate-800 cursor-pointer"
          >
            Làm mới
          </button>
        </div>
      </div>

      {/* Feedback messages */}
      {error && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
          {notice}
        </p>
      )}

      {/* ═══ TAB 1: THỰC HIỆN LỆNH (GUIDED 5-STEP WORKFLOW) ═══════════════ */}
      {modalTab === 'execute' && (
        <div className="space-y-4">
          {data.completion && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-emerald-900">
              <p className="font-semibold">
                Đã hoàn thành {data.completion.completedQuantity} {data.completion.uom} ·{' '}
                {new Date(data.completion.completedAt).toLocaleString('vi-VN')}
              </p>
              <p className="mt-1 text-emerald-800/90">
                Đã lưu bằng chứng nhập kho thành phẩm và giải phóng phần vật tư còn giữ.
              </p>
            </div>
          )}

          {!closed && (
            <>
              {/* 5-Step Progress Pills */}
              <div className="flex flex-wrap gap-1.5">
                {stepperItems.map((step) => {
                  const isCurrent = activeStep === step.num;
                  return (
                    <button
                      key={step.num}
                      type="button"
                      onClick={() => setSelectedStep(step.num)}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-[#1E6B43] text-white shadow-2xs'
                          : step.done
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200/80 hover:bg-emerald-100/70'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      <span className="font-bold">{step.done && !isCurrent ? '✓' : step.num}</span>
                      <span>{step.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* STEP 1: QUY TRÌNH (3 CÔNG ĐOẠN CHUẨN) */}
              {activeStep === 1 && (
                <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Bước 1 · Chuẩn bị kho &amp; quy trình công đoạn
                    </h4>
                    {step1Done && <span className="text-xs font-semibold text-emerald-700">✓ Đã sẵn sàng</span>}
                  </div>

                  {!data.routing.length ? (
                    <div className="space-y-3">
                      <p className="text-slate-600 dark:text-slate-300">
                        Áp dụng quy trình xưởng rút gọn gồm <strong>3 công đoạn</strong>:
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        {DEFAULT_STAGES.map((stage, index) => (
                          <div key={stage.code} className="inline-flex items-center gap-1.5">
                            <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-medium text-emerald-900">
                              {index + 1}. {stage.name}
                            </span>
                            {index < DEFAULT_STAGES.length - 1 && <span className="text-slate-400">→</span>}
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button type="button" className={primaryBtn} disabled={disabled} onClick={handleOneClickSetupRouting}>
                          {busy ? 'Đang thiết lập…' : 'Thiết lập & áp dụng 3 công đoạn'}
                        </button>
                        <button
                          type="button"
                          className={secondaryBtn}
                          onClick={() => setCustomRoutingOpen((value) => !value)}
                        >
                          {customRoutingOpen ? 'Ẩn tùy chỉnh' : 'Tùy chỉnh công đoạn'}
                        </button>
                      </div>

                      {customRoutingOpen && (
                        <div className="space-y-1.5 pt-2">
                          <label className="block text-slate-500">Mỗi dòng theo định dạng: mã | tên công đoạn</label>
                          <textarea
                            aria-label="Quy trình công đoạn"
                            rows={4}
                            className={inputCls}
                            value={operationsText}
                            disabled={disabled}
                            onChange={(event) => setOperationsText(event.target.value)}
                          />
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {needsCatalogPrep && (
                        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900 space-y-2">
                          <p>Cần đăng ký mã hàng &amp; vị trí kho cho lệnh trước khi xuất vật tư hoặc nhập thành phẩm.</p>
                          <button
                            type="button"
                            className={primaryBtn}
                            disabled={disabled}
                            onClick={() =>
                              void runSequence(
                                [
                                  async () => {
                                    await postAction('prepare_catalog');
                                  },
                                ],
                                'Đã chuẩn bị danh mục kho cho lệnh.'
                              )
                            }
                          >
                            Chuẩn bị danh mục kho
                          </button>
                        </div>
                      )}

                      {data.routing.map((revision) => (
                        <div
                          key={revision.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3"
                        >
                          <div>
                            <p className="font-medium text-slate-900">
                              Quy trình {revision.revisionCode} · {revision.status === 'approved' ? 'Đã duyệt' : 'Bản nháp'}
                            </p>
                            <p className="mt-0.5 text-[11px] text-slate-500">
                              {revision.operations.map((op) => op.operationName).join(' → ')}
                            </p>
                          </div>
                          {!data.operations.length && (
                            <button
                              type="button"
                              className={primaryBtn}
                              disabled={disabled || (revision.status === 'draft' && !data.permissions.canApproveRouting)}
                              onClick={handleOneClickSetupRouting}
                            >
                              {revision.status === 'draft' ? 'Duyệt & áp dụng vào lệnh' : 'Áp dụng vào lệnh'}
                            </button>
                          )}
                        </div>
                      ))}

                      {step1Done && (
                        <div className="flex justify-end">
                          <button type="button" className={primaryBtn} onClick={() => setSelectedStep(2)}>
                            Tiếp tục Bước 2 · Xuất vật tư →
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* STEP 2: XUẤT VẬT TƯ */}
              {activeStep === 2 && (
                <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-white">Bước 2 · Xuất vật tư cho xưởng</h4>
                    {step2Done && <span className="text-xs font-semibold text-emerald-700">✓ Đã có {issues.length} phiếu xuất</span>}
                  </div>

                  <ProductionMaterialIssuePanel
                    key={`${orderId}:${version}`}
                    projectId={projectId}
                    orderId={orderId}
                    allowLegacyIssue={false}
                    allowReturns={!closed && data.executions.length === 0}
                    onChanged={() => {
                      setVersion((value) => value + 1);
                      onChanged();
                    }}
                  />

                  {needsCatalogPrep ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900 space-y-2">
                      <p>Cần chuẩn bị danh mục kho ở Bước 1 trước khi xuất vật tư.</p>
                      <button type="button" className={primaryBtn} onClick={() => setSelectedStep(1)}>
                        Quay lại Bước 1
                      </button>
                    </div>
                  ) : !step2Done || issueMoreOpen ? (
                    <div className="space-y-2.5 rounded-xl border border-slate-200/80 p-3">
                      <PremiumSelect
                        ariaLabel="Vật tư xuất"
                        value={selectedRequirementId}
                        options={requirements}
                        onChange={(val) => {
                          setRequirement(val);
                          setIssueQuantity('');
                        }}
                        disabled={disabled}
                      />
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="flex-1 min-w-[140px] block text-slate-600">
                          Số lượng thực xuất
                          <input
                            aria-label="Số lượng thực xuất"
                            type="number"
                            min="0.000001"
                            step="0.000001"
                            className={`mt-1 ${inputCls}`}
                            value={effectiveIssueQty}
                            onChange={(event) => setIssueQuantity(event.target.value)}
                          />
                        </label>
                        <button
                          type="button"
                          className={primaryBtn}
                          disabled={disabled || !selectedRequirementId || !(Number(effectiveIssueQty) > 0)}
                          onClick={() =>
                            void runSequence(
                              [
                                async () => {
                                  await postAction('issue', {
                                    requirementId: selectedRequirementId,
                                    quantity: Number(effectiveIssueQty),
                                  });
                                },
                              ],
                              'Đã xuất vật tư và lưu bằng chứng.'
                            )
                          }
                        >
                          {busy ? 'Đang xuất…' : 'Xuất vật tư'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button type="button" className={secondaryBtn} onClick={() => setIssueMoreOpen(true)}>
                        + Xuất thêm vật tư
                      </button>
                      <button type="button" className={primaryBtn} onClick={() => setSelectedStep(3)}>
                        Tiếp tục Bước 3 · Gia công &amp; Lắp ráp →
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* STEP 3: GIA CÔNG, LẮP RÁP & SẢN LƯỢNG */}
              {activeStep === 3 && (
                <div className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Bước 3 · Sản lượng &amp; tiến độ công đoạn
                    </h4>
                    {step3Done && <span className="text-xs font-semibold text-emerald-700">✓ Hoàn tất sản xuất</span>}
                  </div>

                  {/* 3A: Ghi nhận sản lượng (smart-defaulted, 1 click) */}
                  {!step2Done ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900 space-y-2">
                      <p>Cần xuất vật tư ở Bước 2 trước khi ghi nhận kết quả sản xuất.</p>
                      <button type="button" className={primaryBtn} onClick={() => setSelectedStep(2)}>
                        Đi tới Bước 2 · Xuất vật tư
                      </button>
                    </div>
                  ) : data.executions.length === 0 || showMoreOutput ? (
                    <div className="space-y-2.5 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-800">Ghi nhận sản lượng</span>
                        <button
                          type="button"
                          onClick={() => setShowDefectFields((value) => !value)}
                          className="text-[11px] font-medium text-slate-500 underline hover:text-slate-800 cursor-pointer"
                        >
                          {showDefectFields ? 'Ẩn lỗi / phế' : 'Có hàng không đạt / phế?'}
                        </button>
                      </div>

                      {issues.length > 1 && (
                        <PremiumSelect
                          ariaLabel="Bằng chứng xuất vật tư"
                          options={issues}
                          value={selectedMovement}
                          onChange={setMovement}
                          disabled={disabled}
                        />
                      )}

                      <div className={`grid gap-2 ${showDefectFields ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-1 sm:grid-cols-2'}`}>
                        <label className="block text-slate-600">
                          Số lượng đạt ({data.order.uom})
                          <input
                            aria-label="Đạt"
                            className={`mt-1 ${inputCls}`}
                            type="number"
                            min="0"
                            step="0.000001"
                            value={effectiveAccepted}
                            onChange={(event) => setAccepted(event.target.value)}
                          />
                        </label>
                        {showDefectFields && (
                          <>
                            <label className="block text-slate-600">
                              Thực hiện
                              <input
                                aria-label="Thực hiện"
                                className={`mt-1 ${inputCls}`}
                                type="number"
                                min="0"
                                step="0.000001"
                                value={computedActual}
                                onChange={(event) => setActual(event.target.value)}
                              />
                            </label>
                            <label className="block text-slate-600">
                              Không đạt
                              <input
                                aria-label="Không đạt"
                                className={`mt-1 ${inputCls}`}
                                type="number"
                                min="0"
                                step="0.000001"
                                value={rejected}
                                onChange={(event) => setRejected(event.target.value)}
                              />
                            </label>
                            <label className="block text-slate-600">
                              Phế
                              <input
                                aria-label="Phế"
                                className={`mt-1 ${inputCls}`}
                                type="number"
                                min="0"
                                step="0.000001"
                                value={scrap}
                                onChange={(event) => setScrap(event.target.value)}
                              />
                            </label>
                          </>
                        )}
                        <div className="flex items-end">
                          <button
                            type="button"
                            className={`${primaryBtn} w-full`}
                            disabled={disabled || !selectedMovement || !(Number(computedActual) > 0)}
                            onClick={() =>
                              void runSequence(
                                [
                                  async () => {
                                    await postAction('record_output', {
                                      movementId: selectedMovement,
                                      actual: Number(computedActual),
                                      accepted: Number(effectiveAccepted),
                                      rejected: Number(effectiveRejected),
                                      scrap: Number(effectiveScrap),
                                    });
                                    setShowMoreOutput(false);
                                  },
                                ],
                                'Đã ghi nhận sản lượng.'
                              )
                            }
                          >
                            {busy ? 'Đang lưu…' : 'Xác nhận sản lượng'}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/70 px-3 py-2 text-emerald-900">
                      <span>
                        ✓ Đã ghi nhận sản lượng: <strong>{totalActualRecorded} {data.order.uom}</strong>
                      </span>
                      {remainingTarget > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowMoreOutput(true)}
                          className="text-xs font-semibold text-[#1E6B43] underline cursor-pointer"
                        >
                          + Ghi nhận thêm
                        </button>
                      )}
                    </div>
                  )}

                  {/* 3B: Compact single-row stage list */}
                  <div className="space-y-2">
                    <h5 className="text-xs font-semibold text-slate-700 dark:text-slate-300">Tiến độ công đoạn</h5>
                    {data.operations.length === 0 ? (
                      <p className="text-slate-500">Chưa áp dụng quy trình công đoạn (Bước 1).</p>
                    ) : (
                      <div className="divide-y divide-slate-100 rounded-xl border border-slate-200/80 dark:divide-slate-800 dark:border-slate-700">
                        {sortedOperations.map((op, opIndex) => {
                          const meta = operationMeta.get(op.routingOperationId);
                          const isQcStage = meta?.code === 'workshop_qc';
                          const isDone = op.status === 'completed';
                          const isBlocking = blockingStageId === op.id;
                          const priorRequiredDone = sortedOperations
                            .slice(0, opIndex)
                            .every((prev) => operationMeta.get(prev.routingOperationId)?.required === false || prev.status === 'completed');

                          return (
                            <div key={op.id} className="p-3 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span
                                    className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                                      isDone
                                        ? 'bg-emerald-100 text-emerald-700'
                                        : op.status === 'in_progress'
                                          ? 'bg-blue-100 text-blue-700'
                                          : op.status === 'blocked'
                                            ? 'bg-amber-100 text-amber-800'
                                            : 'bg-slate-100 text-slate-500'
                                    }`}
                                  >
                                    {isDone ? '✓' : opIndex + 1}
                                  </span>
                                  <span className={`font-semibold ${!priorRequiredDone && !isDone ? 'text-slate-400' : 'text-slate-900 dark:text-slate-100'}`}>
                                    {meta?.name || 'Công đoạn'}
                                  </span>
                                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                    {STATE_LABELS[op.status] || op.status}
                                  </span>
                                </div>

                                {!isDone && (
                                  !priorRequiredDone ? (
                                    <span className="text-[11px] text-slate-400">Chờ bước trước</span>
                                  ) : (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {op.status !== 'in_progress' && (
                                        <button
                                          type="button"
                                          className={secondaryBtn}
                                          disabled={disabled}
                                          onClick={() => handleStartStage(op.id, op.status)}
                                        >
                                          Bắt đầu
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        className={primaryBtn}
                                        disabled={disabled || (!isQcStage && data.executions.length === 0)}
                                        onClick={() => handleCompleteStage(op.id, op.status, isQcStage)}
                                      >
                                        {isQcStage && !qcDecisionRecorded ? 'Chuyển sang KCS →' : 'Hoàn thành'}
                                      </button>
                                      {op.status !== 'blocked' && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setBlockingStageId(isBlocking ? null : op.id);
                                            setStageReason('');
                                          }}
                                          className="px-2 py-1 text-[11px] text-amber-700 hover:underline cursor-pointer"
                                        >
                                          Báo vướng
                                        </button>
                                      )}
                                    </div>
                                  )
                                )}
                              </div>

                              {isBlocking && (
                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                  <input
                                    aria-label="Lý do vướng công đoạn"
                                    placeholder="Nhập lý do vướng…"
                                    className={`flex-1 ${inputCls}`}
                                    value={stageReason}
                                    onChange={(event) => setStageReason(event.target.value)}
                                  />
                                  <button
                                    type="button"
                                    disabled={disabled || !stageReason.trim()}
                                    onClick={() =>
                                      void runSequence(
                                        [
                                          async () => {
                                            await postAction('stage', {
                                              operationId: op.id,
                                              status: 'blocked',
                                              reason: stageReason.trim(),
                                            });
                                            setBlockingStageId(null);
                                            setStageReason('');
                                          },
                                        ],
                                        'Đã ghi nhận vướng công đoạn.'
                                      )
                                    }
                                    className="rounded-xl border border-amber-500 px-3 py-2 text-xs font-medium text-amber-700 disabled:opacity-40 cursor-pointer"
                                  >
                                    Lưu vướng
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {step3Done && (
                    <div className="flex justify-end">
                      <button type="button" className={primaryBtn} onClick={() => setSelectedStep(4)}>
                        Tiếp tục Bước 4 · KCS →
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* STEP 4: KCS XƯỞNG */}
              {activeStep === 4 && (
                <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-white">Bước 4 · KCS / Nghiệm thu xưởng</h4>
                    {step4Done && <span className="text-xs font-semibold text-emerald-700">✓ Đã duyệt KCS</span>}
                  </div>

                  {!data.permissions.canQc ? (
                    <p className="text-slate-500">Tài khoản chưa có quyền phê duyệt KCS xưởng.</p>
                  ) : data.executions.length === 0 ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900 space-y-2">
                      <p>Cần ghi nhận sản lượng ở Bước 3 trước khi thực hiện KCS.</p>
                      <button type="button" className={primaryBtn} onClick={() => setSelectedStep(3)}>
                        Quay lại Bước 3
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-slate-600">
                          Số lượng kiểm định đạt: <strong>{effectiveQcQty} {data.order.uom}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowAdvancedQc((value) => !value)}
                          className="text-[11px] font-medium text-slate-500 underline hover:text-slate-800 cursor-pointer"
                        >
                          {showAdvancedQc ? 'Thu gọn tùy chọn' : 'Xử lý hàng lỗi / chỉnh số lượng'}
                        </button>
                      </div>

                      {showAdvancedQc && (
                        <div className="grid gap-2 sm:grid-cols-2">
                          <PremiumSelect
                            ariaLabel="Kết quả cần kiểm định"
                            options={executions}
                            value={selectedExecution}
                            onChange={setQualityExecution}
                            disabled={disabled}
                          />
                          <PremiumSelect
                            ariaLabel="Nhóm số lượng kiểm định"
                            options={[
                              { value: 'accepted', label: 'Số lượng đạt' },
                              { value: 'rejected', label: 'Số lượng không đạt' },
                              { value: 'scrap', label: 'Số lượng phế' },
                            ]}
                            value={qualitySource}
                            onChange={setQualitySource}
                          />
                          <PremiumSelect
                            ariaLabel="Kết luận chất lượng"
                            options={[
                              { value: 'accepted', label: 'Chấp nhận' },
                              { value: 'discard_reject', label: 'Loại bỏ hàng không đạt' },
                              { value: 'scrap', label: 'Xác nhận phế' },
                            ]}
                            value={disposition}
                            onChange={setDisposition}
                          />
                          <input
                            aria-label="Số lượng kiểm định"
                            className={inputCls}
                            type="number"
                            min="0.000001"
                            step="0.000001"
                            placeholder="Số lượng kiểm định"
                            value={effectiveQcQty}
                            onChange={(event) => setQualityQuantity(event.target.value)}
                          />
                        </div>
                      )}

                      <div className="space-y-2">
                        <PremiumSelect
                          ariaLabel="Bằng chứng kiểm định đã lưu"
                          placeholder="Chọn ảnh / biên bản KCS đã lưu…"
                          options={data.qualityEvidence.map((item) => ({
                            value: item.id,
                            label: `${item.sessionCode} · ${item.fileName}`,
                          }))}
                          value={qualityEvidence}
                          onChange={setQualityEvidence}
                          disabled={disabled}
                        />
                        <Link
                          className="inline-block font-semibold text-[#1E6B43] hover:underline"
                          href={`/dashboard/interior/qc-handover?projectId=${encodeURIComponent(projectId)}`}
                        >
                          + Tải ảnh / biên bản kiểm định tại QC &amp; bàn giao →
                        </Link>
                      </div>

                      <input
                        aria-label="Kết luận kiểm định"
                        className={inputCls}
                        placeholder="Ghi chú kết luận KCS (mặc định: Đạt tiêu chuẩn KCS xưởng)"
                        value={qualityReason}
                        onChange={(event) => setQualityReason(event.target.value)}
                      />

                      <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={confirmed}
                          onChange={(event) => setConfirmed(event.target.checked)}
                        />
                        <span>Tôi xác nhận số lượng và kết luận KCS xưởng.</span>
                      </label>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          className={primaryBtn}
                          disabled={disabled || !confirmed || !(Number(effectiveQcQty) > 0) || !qualityEvidence}
                          onClick={handleSaveQc}
                        >
                          {busy ? 'Đang lưu…' : 'Xác nhận KCS'}
                        </button>
                        {step4Done && (
                          <button type="button" className={primaryBtn} onClick={() => setSelectedStep(5)}>
                            Tiếp tục Bước 5 · Nhập kho →
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* STEP 5: NHẬP KHO THÀNH PHẨM & HOÀN THÀNH LỆNH */}
              {activeStep === 5 && (
                <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Bước 5 · Nhập kho thành phẩm &amp; hoàn thành lệnh
                    </h4>
                    {hasReceipt && <span className="text-xs font-semibold text-emerald-700">✓ Đã nhập {totalReceivedQty} {data.order.uom}</span>}
                  </div>

                  {!step4Done ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900 space-y-2">
                      <p>Cần hoàn thành tất cả công đoạn và KCS (Bước 3–4) trước khi nhập kho thành phẩm.</p>
                      <button type="button" className={primaryBtn} onClick={() => setSelectedStep(step3Done ? 4 : 3)}>
                        Đi tới bước chưa xong
                      </button>
                    </div>
                  ) : (
                    <>
                      {data.warehouseId && remainingReceiptQty > 0 && (
                        <div className="grid gap-2.5 sm:grid-cols-3">
                          <label className="block text-slate-600">
                            Số lượng đạt nhập kho
                            <input
                              aria-label="Số lượng đạt nhập kho"
                              className={`mt-1 ${inputCls}`}
                              type="number"
                              min="0.000001"
                              step="0.000001"
                              value={effectiveReceiptAccepted}
                              onChange={(event) => setReceiptAccepted(event.target.value)}
                            />
                          </label>
                          <label className="block text-slate-600">
                            Số lượng không đạt
                            <input
                              aria-label="Số lượng không đạt đối chiếu"
                              className={`mt-1 ${inputCls}`}
                              type="number"
                              min="0"
                              step="0.000001"
                              value={receiptRejected}
                              onChange={(event) => setReceiptRejected(event.target.value)}
                            />
                          </label>
                          <label className="block text-slate-600">
                            Mã lô thành phẩm
                            <input
                              aria-label="Mã lô thành phẩm"
                              className={`mt-1 ${inputCls}`}
                              placeholder="Mã lô thành phẩm"
                              value={effectiveLot}
                              onChange={(event) => setLot(event.target.value)}
                            />
                          </label>
                          <div className="sm:col-span-3">
                            <button
                              type="button"
                              className={primaryBtn}
                              disabled={disabled || !(Number(effectiveReceiptAccepted) > 0) || !effectiveLot.trim()}
                              onClick={() =>
                                void runSequence(
                                  [
                                    async () => {
                                      await postAction('receive', {
                                        accepted: Number(effectiveReceiptAccepted),
                                        rejected: Number(receiptRejected || 0),
                                        lotNumber: effectiveLot.trim(),
                                      });
                                    },
                                  ],
                                  'Đã nhập kho thành phẩm.'
                                )
                              }
                            >
                              {busy ? 'Đang nhập kho…' : 'Nhập kho thành phẩm'}
                            </button>
                          </div>
                        </div>
                      )}

                      {data.permissions.canComplete && (
                        <div className="pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            className={`${primaryBtn} w-full py-2.5`}
                            disabled={disabled || !hasReceipt}
                            onClick={() =>
                              void runSequence(
                                [
                                  async () => {
                                    await postAction('complete');
                                  },
                                ],
                                'Đã hoàn thành lệnh sản xuất.'
                              )
                            }
                          >
                            {busy ? 'Đang đóng lệnh…' : 'Đối chiếu & hoàn thành lệnh'}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ═══ TAB 2: LỊCH SỬ & HỒ SƠ ═══════════════════════════════════════ */}
      {modalTab === 'history' && (
        <div className="space-y-4">
          {auditTrail}

          <div className="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5 dark:border-slate-700 dark:bg-slate-800/40">
            <h4 className="font-semibold text-slate-800 dark:text-slate-100">Hồ sơ công đoạn, vật tư &amp; KCS đã lưu</h4>

            <div className="space-y-1.5">
              <p className="font-semibold text-slate-700 dark:text-slate-300">Công đoạn ({data.operations.length})</p>
              {data.operations.length === 0 ? (
                <p className="text-slate-500">Chưa áp dụng quy trình công đoạn.</p>
              ) : (
                data.operations.map((operation) => (
                  <p key={operation.id} className="text-slate-700 dark:text-slate-300">
                    {operationMeta.get(operation.routingOperationId)?.name || 'Công đoạn'} ·{' '}
                    {STATE_LABELS[operation.status] || operation.status} · {operation.completedQuantity ?? 0} {data.order.uom}
                    <span className="block text-[11px] text-slate-500">
                      {operation.startedAt ? new Date(operation.startedAt).toLocaleString('vi-VN') : 'Chưa bắt đầu'} →{' '}
                      {operation.completedAt ? new Date(operation.completedAt).toLocaleString('vi-VN') : 'Chưa hoàn tất'}
                    </span>
                  </p>
                ))
              )}
            </div>

            <div className="space-y-1">
              <p className="font-semibold text-slate-700 dark:text-slate-300">Xuất vật tư ({issues.length})</p>
              {issues.length === 0 ? (
                <p className="text-slate-500">Chưa có phiếu xuất vật tư.</p>
              ) : (
                data.evidence.issues.flatMap((issue) =>
                  issue.lines.map((item) => (
                    <p key={item.movement.id} className="text-slate-700 dark:text-slate-300">
                      {data.catalog.find((sku) => sku.id === item.itemId)?.description || item.itemId} · {item.quantity}{' '}
                      <span className="break-all font-mono text-[10px] text-slate-400">({item.movement.id})</span>
                    </p>
                  ))
                )
              )}
            </div>

            <div className="space-y-1">
              <p className="font-semibold text-slate-700 dark:text-slate-300">KCS xưởng ({data.quality.length})</p>
              {data.quality.length === 0 ? (
                <p className="text-slate-500">Chưa có kết quả KCS.</p>
              ) : (
                data.quality.map((item) => (
                  <p key={item.id} className="break-words text-slate-700 dark:text-slate-300">
                    {item.disposition} · {item.quantity} {data.order.uom} · {new Date(item.decidedAt).toLocaleString('vi-VN')}
                    <span className="block text-[11px] text-slate-500">{item.reasonText}</span>
                  </p>
                ))
              )}
            </div>

            <div className="space-y-1">
              <p className="font-semibold text-slate-700 dark:text-slate-300">Nhập kho thành phẩm</p>
              {data.evidence.receipts.length === 0 ? (
                <p className="text-slate-500">Chưa có phiếu nhập kho thành phẩm.</p>
              ) : (
                data.evidence.receipts.flatMap((receipt) =>
                  receipt.lines.map((item) => (
                    <p key={item.movement.id} className="text-slate-700 dark:text-slate-300">
                      {item.quantity} {data.order.uom} · Lô {item.traceabilityEvent.lot_number}{' '}
                      <span className="break-all font-mono text-[10px] text-slate-400">({item.movement.id})</span>
                    </p>
                  ))
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* Footer Quick Links */}
      <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3 dark:border-slate-800">
        <Link
          href={`/dashboard/interior/installation?projectId=${encodeURIComponent(projectId)}`}
          className="font-semibold text-[#1E6B43] hover:underline"
        >
          Thi công lắp đặt →
        </Link>
        <Link
          href={`/dashboard/interior/qc-handover?projectId=${encodeURIComponent(projectId)}`}
          className="font-semibold text-[#1E6B43] hover:underline"
        >
          QC và bàn giao →
        </Link>
      </div>
    </section>
  );
}

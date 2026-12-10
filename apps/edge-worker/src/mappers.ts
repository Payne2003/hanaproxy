import { DbSessionRow, DbUserRow } from './types';

/**
 * PostgREST formats `timestamp(3) without time zone` columns without a trailing `Z`
 * (e.g. `2026-12-10T02:30:00.123`). Appending `Z` guarantees JavaScript `new Date()`
 * in every browser timezone (including UTC+7 Vietnam) treats DB timestamps as UTC.
 */
export function normalizeUtcIso(val: string | null | undefined): string | null {
  if (!val) return null;
  const trimmed = String(val).trim();
  if (!trimmed) return null;
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(trimmed)) {
    return new Date(trimmed).toISOString();
  }
  const isoCandidate = trimmed.includes('T') ? `${trimmed}Z` : `${trimmed.replace(' ', 'T')}Z`;
  const parsed = new Date(isoCandidate);
  return Number.isNaN(parsed.getTime()) ? trimmed : parsed.toISOString();
}

export function mapUser(row: DbUserRow) {
  return {
    id: row.id,
    googleSub: row.google_sub,
    email: row.email,
    emailVerified: Boolean(row.email_verified),
    fullName: row.full_name,
    avatarUrl: row.avatar_url,
    role: row.role,
    status: row.status,
    mfaEnabled: Boolean(row.mfa_enabled),
    mfaSecretEncrypted: row.mfa_secret_encrypted,
    lastLoginAt: normalizeUtcIso(row.last_login_at),
    createdAt: normalizeUtcIso(row.created_at) ?? row.created_at,
    updatedAt: normalizeUtcIso(row.updated_at) ?? row.updated_at
  };
}

export function mapSession(row: DbSessionRow) {
  return {
    id: row.id,
    ipAddress: row.ip_address,
    userAgent: row.user_agent,
    mfaVerifiedAt: normalizeUtcIso(row.mfa_verified_at),
    createdAt: normalizeUtcIso(row.created_at),
    expiresAt: normalizeUtcIso(row.expires_at)
  };
}

export function mapProduct(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    country: String(row.country),
    name: String(row.name),
    slug: String(row.slug),
    protocol: String(row.protocol),
    proxyType: String(row.proxy_type),
    durationDays: Number(row.duration_days ?? 30),
    costPriceVnd: Number(row.cost_price_vnd ?? 0),
    salePriceVnd: Number(row.sale_price_vnd ?? 0),
    manualStockCapacity: Number(row.manual_stock_capacity ?? 0),
    proxy6Enabled: Boolean(row.proxy6_enabled),
    proxy6Version: Number(row.proxy6_version ?? 4),
    description: String(row.description ?? ''),
    features: Array.isArray(row.features) ? row.features : [],
    isActive: Boolean(row.is_active),
    createdAt: normalizeUtcIso(row.created_at as string),
    updatedAt: normalizeUtcIso(row.updated_at as string)
  };
}

export function mapImportBatch(
  row: Record<string, unknown>,
  uploadedBy?: { id: string; email: string; fullName: string }
) {
  return {
    id: String(row.id),
    uploadedById: String(row.uploaded_by_id),
    country: String(row.country),
    originalFileName: String(row.original_file_name),
    storedFilePath: String(row.stored_file_path),
    protocol: String(row.protocol),
    proxyType: String(row.proxy_type),
    costPriceVnd: Number(row.cost_price_vnd ?? 0),
    salePriceVnd: Number(row.sale_price_vnd ?? 0),
    expiresAt: normalizeUtcIso(row.expires_at as string | null),
    totalLines: Number(row.total_lines ?? 0),
    validLines: Number(row.valid_lines ?? 0),
    importedCount: Number(row.imported_count ?? 0),
    duplicateCount: Number(row.duplicate_count ?? 0),
    invalidCount: Number(row.invalid_count ?? 0),
    status: String(row.status),
    errorSummary: row.error_summary ?? [],
    createdAt: normalizeUtcIso(row.created_at as string),
    completedAt: normalizeUtcIso(row.completed_at as string | null),
    ...(uploadedBy ? { uploadedBy } : {})
  };
}

export function mapProxyItemAdmin(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    country: String(row.country),
    host: String(row.host),
    port: Number(row.port),
    ipVersion: Number(row.ip_version ?? 4),
    protocol: String(row.protocol),
    proxyType: String(row.proxy_type),
    costPriceVnd: Number(row.cost_price_vnd ?? 0),
    salePriceVnd: Number(row.sale_price_vnd ?? 0),
    status: String(row.status),
    reservedOrderId: (row.reserved_order_id as string | null) ?? null,
    ownerId: (row.owner_id as string | null) ?? null,
    deliveredAt: normalizeUtcIso(row.delivered_at as string | null),
    expiresAt: normalizeUtcIso(row.expires_at as string | null),
    createdAt: normalizeUtcIso(row.created_at as string)
  };
}

export function mapPaymentSubmission(
  row: Record<string, unknown>,
  extras?: {
    order?: Record<string, unknown>;
    customer?: { id: string; email: string; fullName: string };
  }
) {
  return {
    id: String(row.id),
    orderId: String(row.order_id),
    customerId: String(row.customer_id),
    transactionRef: (row.transaction_ref as string | null) ?? null,
    note: (row.note as string | null) ?? null,
    proofFilePath: (row.proof_file_path as string | null) ?? null,
    proofMimeType: (row.proof_mime_type as string | null) ?? null,
    status: String(row.status),
    reviewedById: (row.reviewed_by_id as string | null) ?? null,
    reviewedAt: normalizeUtcIso(row.reviewed_at as string | null),
    reviewNote: (row.review_note as string | null) ?? null,
    createdAt: normalizeUtcIso(row.created_at as string),
    updatedAt: normalizeUtcIso(row.updated_at as string),
    ...(extras?.order ? { order: extras.order } : {}),
    ...(extras?.customer ? { customer: extras.customer } : {})
  };
}

export function mapOrder(
  row: Record<string, unknown>,
  extras?: {
    customer?: { id: string; email: string; fullName: string };
    paymentSubmissions?: Array<ReturnType<typeof mapPaymentSubmission>>;
  }
) {
  return {
    id: String(row.id),
    orderCode: String(row.order_code),
    transferContent: String(row.transfer_content),
    customerId: String(row.customer_id),
    productId: (row.product_id as string | null) ?? null,
    country: String(row.country),
    protocol: String(row.protocol),
    proxyType: String(row.proxy_type),
    quantity: Number(row.quantity),
    unitCostVnd: Number(row.unit_cost_vnd ?? 0),
    unitPriceVnd: Number(row.unit_price_vnd ?? 0),
    totalCostVnd: Number(row.total_cost_vnd ?? 0),
    totalAmountVnd: Number(row.total_amount_vnd ?? 0),
    status: String(row.status),
    fulfillmentMode: String(row.fulfillment_mode ?? 'INVENTORY'),
    proxy6Version:
      row.proxy6_version !== null && row.proxy6_version !== undefined
        ? Number(row.proxy6_version)
        : null,
    proxy6OrderId: (row.proxy6_order_id as string | null) ?? null,
    fulfillmentError: (row.fulfillment_error as string | null) ?? null,
    reservationExpiresAt: normalizeUtcIso(row.reservation_expires_at as string),
    paymentSnapshot: row.payment_snapshot ?? {},
    idempotencyKey: (row.idempotency_key as string | null) ?? null,
    paidAt: normalizeUtcIso(row.paid_at as string | null),
    deliveredAt: normalizeUtcIso(row.delivered_at as string | null),
    cancelledAt: normalizeUtcIso(row.cancelled_at as string | null),
    cancelReason: (row.cancel_reason as string | null) ?? null,
    createdAt: normalizeUtcIso(row.created_at as string),
    updatedAt: normalizeUtcIso(row.updated_at as string),
    ...(extras?.customer ? { customer: extras.customer } : {}),
    ...(extras?.paymentSubmissions ? { paymentSubmissions: extras.paymentSubmissions } : {})
  };
}

export function mapSupportMessage(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    ticketId: String(row.ticket_id),
    senderId: (row.sender_id as string | null) ?? null,
    senderRole: String(row.sender_role),
    body: String(row.body),
    createdAt: normalizeUtcIso(row.created_at as string)
  };
}

export function mapSupportTicket(
  row: Record<string, unknown>,
  messages: Array<ReturnType<typeof mapSupportMessage>> = []
) {
  return {
    id: String(row.id),
    userId: (row.user_id as string | null) ?? null,
    email: String(row.email),
    fullName: String(row.full_name),
    subject: String(row.subject),
    category: String(row.category ?? 'GENERAL'),
    status: String(row.status),
    orderCode: (row.order_code as string | null) ?? null,
    createdAt: normalizeUtcIso(row.created_at as string),
    updatedAt: normalizeUtcIso(row.updated_at as string),
    messages
  };
}

export function mapAuditLog(
  row: Record<string, unknown>,
  actor?: { id: string; email: string; fullName: string; role: string } | null
) {
  return {
    id: String(row.id),
    actorId: (row.actor_id as string | null) ?? null,
    actorRole: (row.actor_role as string | null) ?? null,
    action: String(row.action),
    resourceType: String(row.resource_type),
    resourceId: (row.resource_id as string | null) ?? null,
    ipAddress: (row.ip_address as string | null) ?? null,
    userAgent: (row.user_agent as string | null) ?? null,
    metadata: row.metadata ?? {},
    createdAt: normalizeUtcIso(row.created_at as string),
    actor: actor ?? null
  };
}

export function mapNotification(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    title: String(row.title),
    message: String(row.message),
    type: String(row.type ?? 'INFO'),
    readAt: normalizeUtcIso(row.read_at as string | null),
    createdAt: normalizeUtcIso(row.created_at as string)
  };
}

export function mapExportJob(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    requestedById: String(row.requested_by_id),
    exportType: String(row.export_type),
    filters: row.filters ?? {},
    status: String(row.status),
    filePath: (row.file_path as string | null) ?? null,
    errorMessage: (row.error_message as string | null) ?? null,
    createdAt: normalizeUtcIso(row.created_at as string),
    completedAt: normalizeUtcIso(row.completed_at as string | null)
  };
}

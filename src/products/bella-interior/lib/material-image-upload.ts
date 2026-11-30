const MESSAGES: Record<string, string> = {
  MATERIAL_IMAGE_REVISION_LOCKED: 'Phiên bản thiết kế đã khóa. Ảnh chỉ được cập nhật trên phiên bản nháp.',
  R2_PRIVATE_STORAGE_NOT_CONFIGURED: 'Kho ảnh chưa được cấu hình. Vui lòng liên hệ quản trị viên.',
  IMAGE_SIZE_INVALID: 'Ảnh vượt quá 4 MB hoặc không có nội dung.',
  IMAGE_FORMAT_INVALID: 'Chỉ hỗ trợ ảnh JPEG, PNG hoặc WebP.',
  IMAGE_CONTENT_INVALID: 'Nội dung ảnh không hợp lệ. Vui lòng chọn ảnh khác.',
  IMAGE_SAVE_UNCERTAIN: 'Chưa xác nhận được ảnh đã lưu. Vui lòng tải lại để kiểm tra ảnh trước khi thử lại.',
  IMAGE_SAVE_CONFLICT: 'Ảnh đã thay đổi hoặc chưa lưu được. Vui lòng tải lại và thử lại.',
};

export async function saveMaterialImage(materialId: string, projectId: string, file: File): Promise<string> {
  const form = new FormData();
  form.set('file', file);
  const response = await fetch(`/api/interior/materials/${encodeURIComponent(materialId)}/image?projectId=${encodeURIComponent(projectId)}`, { method: 'POST', body: form });
  const data = await response.json();
  if (!response.ok || data.success !== true || typeof data.imageUrl !== 'string') {
    throw new Error(MESSAGES[data.error] ?? 'Chưa tải được ảnh lên kho lưu trữ. Vui lòng thử lại.');
  }
  // Invalidate browser image reuse after replacement without exposing a storage key.
  return `${data.imageUrl}&v=${Date.now()}`;
}

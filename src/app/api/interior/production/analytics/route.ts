import { NextResponse } from 'next/server';
import { resolveInteriorContext } from '@/products/bella-interior/lib/server-context';
import { InteriorProductionAnalyticsService, InteriorProductionProjectNotFoundError, InteriorProductionProjectSelectionRequiredError } from '@/products/bella-interior/services/interior-production-analytics.service';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<NextResponse> {
  const ctx = await resolveInteriorContext(request);
  if (!ctx.ok) return ctx.response;

  const url = new URL(request.url);
  const requestedProjectId = url.searchParams.get('projectId') || undefined;

  try {
    const overview = await InteriorProductionAnalyticsService.getProductionOverview(
      ctx.tenantId,
      requestedProjectId,
      ctx.supabase
    );
    return NextResponse.json({
      success: true,
      data: {
        overview,
      },
    }, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    const notFound = error instanceof InteriorProductionProjectNotFoundError;
    if (error instanceof InteriorProductionProjectSelectionRequiredError) {
      return NextResponse.json({ success: false, error: 'PROJECT_SELECTION_REQUIRED', availableProjects: error.availableProjects }, {
        status: 400, headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    }
    return NextResponse.json({ success: false, error: notFound ? 'INTERIOR_PRODUCTION_PROJECT_NOT_FOUND' : 'INTERIOR_PRODUCTION_ANALYTICS_FAILED' }, {
      status: notFound ? 404 : 500, headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  }
}

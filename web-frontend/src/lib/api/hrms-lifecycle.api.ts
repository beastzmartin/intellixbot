import {
  apiClient,
  apiDownloadBlob,
  apiFetch,
  triggerBrowserBlobDownload,
} from './client';
const http = {
  get: <T>(url: string) => apiClient.get<T>(url).then((r) => r.data),
  post: <T>(url: string, body?: unknown) => apiClient.post<T>(url, body).then((r) => r.data),
  put: <T>(url: string, body?: unknown) => apiClient.put<T>(url, body).then((r) => r.data),
  patch: <T>(url: string, body?: unknown) => apiClient.patch<T>(url, body).then((r) => r.data),
  delete: <T>(url: string) => apiClient.delete<T>(url).then((r) => r.data),
};

const base = (wsId: string) => `/workspaces/${wsId}/hrms/lifecycle`;

async function downloadAuthBlob(path: string, fallbackName: string): Promise<void> {
  const { blob, filename } = await apiDownloadBlob(path, { timeoutMs: 60_000 });
  triggerBrowserBlobDownload(blob, filename || fallbackName);
}

export const hrmsLifecycleApi = {
  // 1. Recruitment & ATS
  getCareersSettings: (wsId: string) => http.get<any>(`${base(wsId)}/recruitment/settings`),
  updateCareersSettings: (wsId: string, body: { careersPortalEnabled: boolean; careersConfig?: Record<string, unknown>; employeeRetentionMonths?: number }) =>
    http.patch<any>(`${base(wsId)}/recruitment/settings`, body),
  listRequisitions: (wsId: string, status?: string) =>
    http.get<any[]>(`${base(wsId)}/recruitment/requisitions${status && status !== 'ALL' ? `?status=${status}` : ''}`),
  createRequisition: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/recruitment/requisitions`, body),
  decideRequisition: (
    wsId: string,
    id: string,
    body: { decision: 'APPROVED' | 'REJECTED' | 'CLOSED'; comment?: string; expectedReviewHash?: string; idempotencyKey?: string },
  ) =>
    http.post<any>(`${base(wsId)}/recruitment/requisitions/${id}/decide`, body),
  listOpenings: (wsId: string, status?: string) =>
    http.get<any[]>(`${base(wsId)}/recruitment/openings${status && status !== 'ALL' ? `?status=${status}` : ''}`),
  upsertOpening: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/recruitment/openings`, body),
  getPipeline: (wsId: string, openingId?: string) =>
    http.get<any>(`${base(wsId)}/recruitment/pipeline${openingId ? `?openingId=${encodeURIComponent(openingId)}` : ''}`),
  createApplication: async (wsId: string, data: Record<string, any>, resumeFile?: File | null) => {
    if (!resumeFile) return http.post<any>(`${base(wsId)}/recruitment/applications`, data);
    const form = new FormData();
    Object.entries(data).forEach(([k, v]) => {
      if (v !== undefined && v !== null) form.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    });
    form.append('resume', resumeFile);
    return apiClient<any>(`${base(wsId)}/recruitment/applications`, {
      method: 'POST',
      body: form,
      timeoutMs: 60_000,
    });
  },
  moveStage: (wsId: string, applicationId: string, body: { targetStage: string; status?: string; note?: string; rejectionReason?: string }) =>
    http.post<any>(`${base(wsId)}/recruitment/applications/${applicationId}/stage`, body),
  addCommunication: (wsId: string, candidateId: string, body: { channel: 'EMAIL' | 'CALL' | 'NOTE' | 'MESSAGE'; subject: string; body: string }) =>
    http.post<any>(`${base(wsId)}/recruitment/candidates/${candidateId}/communications`, body),
  downloadResume: (wsId: string, candidateId: string, name?: string) =>
    downloadAuthBlob(`${base(wsId)}/recruitment/candidates/${candidateId}/resume`, `${name || candidateId}-resume.pdf`),
  scheduleInterview: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/recruitment/interviews`, body),
  submitInterviewFeedback: (wsId: string, interviewId: string, body: any) =>
    http.post<any>(`${base(wsId)}/recruitment/interviews/${interviewId}/feedback`, body),
  createOffer: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/recruitment/offers`, body),
  actOnOffer: (
    wsId: string,
    offerId: string,
    body: {
      action: 'APPROVE' | 'SEND' | 'ACCEPT' | 'DECLINE' | 'EXPIRE' | 'WITHDRAW';
      reason?: string;
      expectedAnnualCtc?: number;
      expectedReviewHash?: string;
      idempotencyKey?: string;
    },
  ) =>
    http.post<any>(`${base(wsId)}/recruitment/offers/${offerId}/action`, body),
  downloadOfferPdf: (wsId: string, offerId: string, offerNumber?: string) =>
    downloadAuthBlob(`${base(wsId)}/recruitment/offers/${offerId}/pdf`, `${offerNumber || offerId}.pdf`),
  convertCandidateToEmployee: (wsId: string, applicationId: string, body: any = {}) =>
    http.post<any>(`${base(wsId)}/recruitment/applications/${applicationId}/convert-employee`, body),
  generateAiDraft: (wsId: string, body: { kind: 'JOB_DESCRIPTION' | 'CANDIDATE_SUMMARY' | 'REVIEW_FEEDBACK'; prompt: string; context?: string; tone?: string }) =>
    http.post<{ draftText: string; feature: string; humanReviewRequired: boolean; disclaimer: string }>(`${base(wsId)}/ai/draft`, body),

  // Public Careers Portal (unauthenticated)
  getPublicCareers: async (workspaceSlug: string) => {
    const res = await apiFetch(`/public/careers/${encodeURIComponent(workspaceSlug)}`, {
      authMode: 'public',
    });
    return res.json();
  },
  getPublicJobDetail: async (workspaceSlug: string, openingId: string) => {
    const res = await apiFetch(
      `/public/careers/${encodeURIComponent(workspaceSlug)}/jobs/${encodeURIComponent(openingId)}`,
      { authMode: 'public' },
    );
    return res.json();
  },
  applyPublicJob: async (workspaceSlug: string, openingId: string, data: Record<string, any>, resumeFile?: File | null) => {
    const form = new FormData();
    Object.entries(data).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') form.append(k, String(v));
    });
    if (resumeFile) form.append('resume', resumeFile);
    const res = await apiFetch(
      `/public/careers/${encodeURIComponent(workspaceSlug)}/jobs/${encodeURIComponent(openingId)}/apply`,
      { method: 'POST', body: form, authMode: 'public', timeoutMs: 60_000 },
    );
    return res.json();
  },

  // 2. Onboarding & Probation
  listOnboardingTemplates: (wsId: string) => http.get<any[]>(`${base(wsId)}/onboarding/templates`),
  upsertOnboardingTemplate: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/onboarding/templates`, body),
  listOnboardingPlans: (wsId: string, status?: string) =>
    http.get<{ tasksModuleSubscribed: boolean; items: any[] }>(
      `${base(wsId)}/onboarding/plans${status && status !== 'ALL' ? `?status=${status}` : ''}`,
    ),
  startOnboardingPlan: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/onboarding/plans`, body),
  updateOnboardingTask: (wsId: string, taskId: string, body: { status: string; notes?: string }) =>
    http.patch<any>(`${base(wsId)}/onboarding/tasks/${taskId}`, body),
  submitPreJoiningForm: (wsId: string, planId: string, formData: Record<string, unknown>) =>
    http.post<any>(`${base(wsId)}/onboarding/plans/${planId}/pre-joining`, { formData }),
  submitProbationReview: (wsId: string, planId: string, body: any) =>
    http.post<any>(`${base(wsId)}/onboarding/plans/${planId}/probation-review`, body),

  // 3. Performance Management
  listCycles: (wsId: string) => http.get<any[]>(`${base(wsId)}/performance/cycles`),
  upsertCycle: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/performance/cycles`, body),
  launchCycle: (wsId: string, cycleId: string, employeeIds?: string[]) =>
    http.post<any>(`${base(wsId)}/performance/cycles/${cycleId}/launch`, { employeeIds }),
  listGoals: (wsId: string, params?: { employeeId?: string; cycleId?: string }) => {
    const q = new URLSearchParams();
    if (params?.employeeId) q.set('employeeId', params.employeeId);
    if (params?.cycleId) q.set('cycleId', params.cycleId);
    const qs = q.toString();
    return http.get<any[]>(`${base(wsId)}/performance/goals${qs ? `?${qs}` : ''}`);
  },
  upsertGoal: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/performance/goals`, body),
  listReviews: (wsId: string, params?: { cycleId?: string; employeeId?: string }) => {
    const q = new URLSearchParams();
    if (params?.cycleId) q.set('cycleId', params.cycleId);
    if (params?.employeeId) q.set('employeeId', params.employeeId);
    const qs = q.toString();
    return http.get<any[]>(`${base(wsId)}/performance/reviews${qs ? `?${qs}` : ''}`);
  },
  submitSelfAssessment: (wsId: string, reviewId: string, body: any) =>
    http.post<any>(`${base(wsId)}/performance/reviews/${reviewId}/self`, body),
  submitPeerFeedback: (wsId: string, reviewId: string, body: any) =>
    http.post<any>(`${base(wsId)}/performance/reviews/${reviewId}/peer-feedback`, body),
  submitManagerAssessment: (wsId: string, reviewId: string, body: any) =>
    http.post<any>(`${base(wsId)}/performance/reviews/${reviewId}/manager`, body),
  acknowledgeReview: (wsId: string, reviewId: string, employeeComments?: string) =>
    http.post<any>(`${base(wsId)}/performance/reviews/${reviewId}/acknowledge`, { employeeComments }),
  submitRecommendation: (wsId: string, reviewId: string, body: any) =>
    http.post<any>(`${base(wsId)}/performance/reviews/${reviewId}/recommendation`, body),
  decideRecommendation: (
    wsId: string,
    reviewId: string,
    decisionOrBody:
      | 'APPROVED'
      | 'REJECTED'
      | { decision: 'APPROVED' | 'REJECTED'; comment?: string; expectedCycleVersion?: number; expectedReviewHash?: string; idempotencyKey?: string },
  ) =>
    http.post<any>(
      `${base(wsId)}/performance/reviews/${reviewId}/recommendation/decide`,
      typeof decisionOrBody === 'string' ? { decision: decisionOrBody } : decisionOrBody,
    ),
  withdrawRecommendation: (wsId: string, reviewId: string, reason?: string) =>
    http.post<any>(`${base(wsId)}/performance/reviews/${reviewId}/recommendation/withdraw`, { reason }),
  getTaskInsights: (wsId: string, employeeId: string) =>
    http.get<any>(`${base(wsId)}/performance/employees/${employeeId}/task-insights`),
  listPips: (wsId: string) => http.get<any[]>(`${base(wsId)}/performance/pips`),
  createPip: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/performance/pips`, body),
  addPipCheckIn: (wsId: string, pipId: string, body: any) =>
    http.post<any>(`${base(wsId)}/performance/pips/${pipId}/check-in`, body),

  // 4. Learning, Skills & Succession
  listSkills: (wsId: string) => http.get<{ skills: any[]; competencies: any[]; employeeSkills: any[] }>(`${base(wsId)}/learning/skills`),
  upsertSkill: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/learning/skills`, body),
  upsertCompetency: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/learning/competencies`, body),
  upsertEmployeeSkill: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/learning/employee-skills`, body),
  getSkillGaps: (wsId: string, departmentId?: string) =>
    http.get<{ items: any[] }>(`${base(wsId)}/learning/skill-gaps${departmentId ? `?departmentId=${departmentId}` : ''}`),
  listPrograms: (wsId: string) => http.get<{ programs: any[]; enrollments: any[] }>(`${base(wsId)}/learning/programs`),
  upsertProgram: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/learning/programs`, body),
  enrollEmployees: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/learning/enrollments`, body),
  updateEnrollment: (wsId: string, enrollmentId: string, body: any) =>
    http.patch<any>(`${base(wsId)}/learning/enrollments/${enrollmentId}`, body),
  listCertifications: (wsId: string) => http.get<any[]>(`${base(wsId)}/learning/certifications`),
  createCertification: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/learning/certifications`, body),
  listSuccession: (wsId: string) => http.get<any[]>(`${base(wsId)}/learning/succession`),
  upsertSuccession: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/learning/succession`, body),

  // 5. Assets, Helpdesk & Grievances
  listAssets: (wsId: string, params?: { status?: string; category?: string; mineOnly?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.status && params.status !== 'ALL') q.set('status', params.status);
    if (params?.category && params.category !== 'ALL') q.set('category', params.category);
    if (params?.mineOnly) q.set('mineOnly', 'true');
    const qs = q.toString();
    return http.get<any[]>(`${base(wsId)}/assets${qs ? `?${qs}` : ''}`);
  },
  upsertAsset: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/assets`, body),
  assignAsset: (wsId: string, assetId: string, body: any) => http.post<any>(`${base(wsId)}/assets/${assetId}/assign`, body),
  returnAsset: (wsId: string, assetId: string, body: any) => http.post<any>(`${base(wsId)}/assets/${assetId}/return`, body),
  acknowledgeAsset: (wsId: string, assignmentId: string) =>
    http.post<any>(`${base(wsId)}/assets/assignments/${assignmentId}/acknowledge`, {}),
  listTickets: (wsId: string, status?: string) =>
    http.get<any[]>(`${base(wsId)}/helpdesk/tickets${status && status !== 'ALL' ? `?status=${status}` : ''}`),
  createTicket: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/helpdesk/tickets`, body),
  replyTicket: (wsId: string, ticketId: string, body: any) =>
    http.post<any>(`${base(wsId)}/helpdesk/tickets/${ticketId}/reply`, body),
  listGrievances: (wsId: string) => http.get<{ canManage: boolean; items: any[] }>(`${base(wsId)}/grievances`),
  createGrievance: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/grievances`, body),
  updateGrievance: (wsId: string, grievanceId: string, body: any) =>
    http.patch<any>(`${base(wsId)}/grievances/${grievanceId}`, body),

  // 6. Offboarding
  listOffboarding: (wsId: string, status?: string) =>
    http.get<{ tasksModuleSubscribed: boolean; payrollModuleEnabled: boolean; items: any[] }>(
      `${base(wsId)}/offboarding/cases${status && status !== 'ALL' ? `?status=${status}` : ''}`,
    ),
  initiateOffboarding: (wsId: string, body: any) => http.post<any>(`${base(wsId)}/offboarding/cases`, body),
  decideOffboarding: (
    wsId: string,
    caseId: string,
    body: {
      decision: 'APPROVE' | 'REJECT' | 'WITHDRAW';
      approvedLastWorkingDate?: string;
      noticeBuyoutDays?: number;
      comment?: string;
      expectedReviewHash?: string;
      idempotencyKey?: string;
    },
  ) =>
    http.post<any>(`${base(wsId)}/offboarding/cases/${caseId}/decide`, body),
  updateClearance: (wsId: string, itemId: string, body: any) =>
    http.patch<any>(`${base(wsId)}/offboarding/clearances/${itemId}`, body),
  submitExitInterview: (wsId: string, caseId: string, responses: Record<string, unknown>) =>
    http.post<any>(`${base(wsId)}/offboarding/cases/${caseId}/exit-interview`, { responses }),
  reassignTasks: (wsId: string, caseId: string, targetUserId: string) =>
    http.post<any>(`${base(wsId)}/offboarding/cases/${caseId}/reassign-tasks`, { targetUserId }),
  revokeAccess: (wsId: string, caseId: string) =>
    http.post<any>(`${base(wsId)}/offboarding/cases/${caseId}/revoke-access`, {}),
  initiateFnf: (wsId: string, caseId: string, body: { periodKey: string; notes?: string }) =>
    http.post<any>(`${base(wsId)}/offboarding/cases/${caseId}/initiate-fnf`, body),
  generateExitLetters: (wsId: string, caseId: string) =>
    http.post<any>(`${base(wsId)}/offboarding/cases/${caseId}/generate-letters`, {}),
};

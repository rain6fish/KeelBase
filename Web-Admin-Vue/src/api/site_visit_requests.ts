// SPDX-License-Identifier: Apache-2.0

import { api } from './client';

export interface AdminSiteVisitRequest {
  id: number;
  userId: number | null;
  title: string;
  visitDate: string;
  note: string;
  status: string;
  customerId: number;
  createdAt: string;
}

export const site_visit_requestsApi = {
  async list(): Promise<AdminSiteVisitRequest[]> {
    const res = await api.get(`/site_visit_requests/admin/all`);
    return res as AdminSiteVisitRequest[];
  },
  async remove(id: number): Promise<void> {
    await api.delete(`/site_visit_requests/admin/${id}`);
  },
};

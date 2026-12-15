import { Ward } from '../models/Ward';
import { Department } from '../models/Department';
import { User } from '../models/User';
import { env } from '../config/env';

const REF_CACHE_TTL_MS = 5 * 60 * 1000;

export interface ReferenceCacheData {
  wards: any[];
  departments: any[];
  wardsById: Map<string, any>;
  deptsById: Map<string, any>;
  expiresAt: number;
}

let cachedRefs: ReferenceCacheData | null = null;
let inFlightRefPromise: Promise<ReferenceCacheData> | null = null;

/**
 * Clears the cached Ward and Department maps after administrative updates.
 */
export function invalidateReferenceCache() {
  cachedRefs = null;
}

/**
 * Loads Ward and Department reference collections with a 5-minute TTL and single-flight deduplication.
 */
export async function getReferenceData(): Promise<ReferenceCacheData> {
  const useCache = env.NODE_ENV !== 'test';
  const now = Date.now();

  if (useCache && cachedRefs && cachedRefs.expiresAt > now) {
    return cachedRefs;
  }

  if (inFlightRefPromise) {
    return inFlightRefPromise;
  }

  inFlightRefPromise = (async () => {
    try {
      const [wards, departments] = await Promise.all([
        Ward.find().lean(),
        Department.find().sort({ name: 1 }).lean(),
      ]);

      const data: ReferenceCacheData = {
        wards,
        departments,
        wardsById: new Map(wards.map((w: any) => [w._id.toString(), w])),
        deptsById: new Map(departments.map((d: any) => [d._id.toString(), d])),
        expiresAt: Date.now() + REF_CACHE_TTL_MS,
      };

      if (useCache) {
        cachedRefs = data;
      }
      return data;
    } finally {
      inFlightRefPromise = null;
    }
  })();

  return inFlightRefPromise;
}

export interface EnrichOptions {
  preloadedUsers?: any[];
  userFields?: string[];
}

/**
 * Hydrates lean documents with cached Ward/Department metadata and 1 batched User lookup,
 * eliminating multi-collection Mongoose .populate() round-trips.
 */
export async function enrichDocsWithRefs(
  docs: any[],
  options: EnrichOptions = {}
): Promise<any[]> {
  if (!docs || docs.length === 0) return docs;

  const userFields = options.userFields || ['assignedOfficerId', 'reportedBy'];
  const userMap = new Map<string, any>(
    (options.preloadedUsers || []).map((u: any) => [u._id.toString(), u])
  );
  const missingUserIds = new Set<string>();

  for (const doc of docs) {
    for (const field of userFields) {
      const val = doc[field];
      if (!val) continue;
      const idStr = typeof val === 'object' && val._id ? val._id.toString() : val.toString();
      if (!userMap.has(idStr)) {
        missingUserIds.add(idStr);
      }
    }
  }

  const [refs, fetchedUsers] = await Promise.all([
    getReferenceData(),
    missingUserIds.size > 0
      ? User.find({ _id: { $in: Array.from(missingUserIds) } })
          .select('name email phone badgeNumber designation')
          .lean()
      : Promise.resolve([]),
  ]);

  for (const u of fetchedUsers as any[]) {
    userMap.set(u._id.toString(), u);
  }

  return docs.map((doc) => {
    const hydrated: any = { ...doc };

    if (doc.wardId) {
      const w = refs.wardsById.get(doc.wardId.toString());
      hydrated.wardId = w
        ? { _id: w._id, wardNumber: w.wardNumber, name: w.name, zone: w.zone }
        : null;
    }

    if (doc.departmentId) {
      const d = refs.deptsById.get(doc.departmentId.toString());
      hydrated.departmentId = d
        ? { _id: d._id, name: d.name, code: d.code, slug: d.slug, icon: d.icon }
        : null;
    }

    for (const field of userFields) {
      const val = doc[field];
      if (!val) continue;
      const idStr = typeof val === 'object' && val._id ? val._id.toString() : val.toString();
      hydrated[field] = userMap.get(idStr) || null;
    }

    return hydrated;
  });
}

import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { User } from '../models/User';
import { Complaint } from '../models/Complaint';
import { ComplaintAssignment } from '../models/ComplaintAssignment';
import { ComplaintStatusHistory } from '../models/ComplaintStatusHistory';
import { Ward } from '../models/Ward';
import { storageService } from '../services/storage/storageService';
import { aiService } from '../ai/aiService';
import { createNotification, emitToRole, emitToUser } from '../services/notificationService';
import { logAuditAction } from '../middleware/audit';
import { getReferenceData } from '../utils/refCache';
import { LifecycleError } from '../services/complaintLifecycleService';
import { assignWorkerToComplaint } from '../services/assignmentService';
import { workerStartWork, workerSubmitCompletionEvidence } from '../services/resolutionWorkflowService';

const BASELINE_FIELD_OFFICERS = [
  {
    _id: 'fo-pwd-101',
    name: 'Er. Rajesh Patel',
    role: 'field_officer',
    designation: 'Senior Executive Engineer (Roads & Bridges)',
    badgeNumber: 'GOV-FO-PWD-101',
    email: 'officer.rajesh@civicconnect.gov.in',
    phone: '+91 98351 04921',
    department: { _id: 'dept-pwd', name: 'Public Works Dept (Roads & Bridges)', slug: 'public_works', icon: 'hammer' },
    departmentId: { _id: 'dept-pwd', name: 'Public Works Dept (Roads & Bridges)', slug: 'public_works', icon: 'hammer' },
    ward: { wardNumber: 14, name: 'Sakchi & Bistupur Corridor' },
    wardId: { wardNumber: 14, name: 'Sakchi & Bistupur Corridor' },
    status: 'In Field Remediation',
    gpsStatus: 'GPS Linked • Sector 4 Transit Bypass',
    activeTasks: 3,
    activeOrders: 3,
    resolvedThisMonth: 28,
    onTimeRate: '98.5%',
  },
  {
    _id: 'fo-pwd-102',
    name: 'Er. Amitav Ganguly',
    role: 'field_officer',
    designation: 'Executive Asphalt & Pothole Squad Lead',
    badgeNumber: 'GOV-FO-PWD-102',
    email: 'officer.amitav@civicconnect.gov.in',
    phone: '+91 98351 04922',
    department: { _id: 'dept-pwd', name: 'Public Works Dept (Roads & Bridges)', slug: 'public_works', icon: 'hammer' },
    departmentId: { _id: 'dept-pwd', name: 'Public Works Dept (Roads & Bridges)', slug: 'public_works', icon: 'hammer' },
    ward: { wardNumber: 2, name: 'Bistupur North Outer Road' },
    wardId: { wardNumber: 2, name: 'Bistupur North Outer Road' },
    status: 'In Field Remediation',
    gpsStatus: 'GPS Linked • Outer Ring Expressway Km 12',
    activeTasks: 2,
    activeOrders: 2,
    resolvedThisMonth: 24,
    onTimeRate: '99.0%',
  },
  {
    _id: 'fo-pwd-103',
    name: 'Er. Harishanker Tiwari',
    role: 'field_officer',
    designation: 'Structural Safety & Flyover Inspector',
    badgeNumber: 'GOV-FO-PWD-103',
    email: 'officer.harishanker@civicconnect.gov.in',
    phone: '+91 98351 04923',
    department: { _id: 'dept-pwd', name: 'Public Works Dept (Roads & Bridges)', slug: 'public_works', icon: 'hammer' },
    departmentId: { _id: 'dept-pwd', name: 'Public Works Dept (Roads & Bridges)', slug: 'public_works', icon: 'hammer' },
    ward: { wardNumber: 9, name: 'Mango Bridge & Highway Hub' },
    wardId: { wardNumber: 9, name: 'Mango Bridge & Highway Hub' },
    status: 'In Field Remediation',
    gpsStatus: 'GPS Linked • Old Court Flyover Pier 4',
    activeTasks: 4,
    activeOrders: 4,
    resolvedThisMonth: 31,
    onTimeRate: '97.2%',
  },
  {
    _id: 'fo-swm-201',
    name: 'Smt. Priya Sharma',
    role: 'field_officer',
    designation: 'Municipal Sanitation Zonal Officer',
    badgeNumber: 'GOV-FO-SWM-201',
    email: 'officer.priya@civicconnect.gov.in',
    phone: '+91 98351 09842',
    department: { _id: 'dept-swm', name: 'Solid Waste & Municipal Sanitation', slug: 'sanitation', icon: 'trash-2' },
    departmentId: { _id: 'dept-swm', name: 'Solid Waste & Municipal Sanitation', slug: 'sanitation', icon: 'trash-2' },
    ward: { wardNumber: 8, name: 'Bistupur Central Market' },
    wardId: { wardNumber: 8, name: 'Bistupur Central Market' },
    status: 'In Field Remediation',
    gpsStatus: 'GPS Linked • Bistupur Solid Waste Station',
    activeTasks: 2,
    activeOrders: 2,
    resolvedThisMonth: 34,
    onTimeRate: '99.1%',
  },
  {
    _id: 'fo-swm-202',
    name: 'Shri Ramesh Soren',
    role: 'field_officer',
    designation: 'Hazardous & Bio-Medical Waste Inspector',
    badgeNumber: 'GOV-FO-SWM-202',
    email: 'officer.ramesh.swm@civicconnect.gov.in',
    phone: '+91 98351 09843',
    department: { _id: 'dept-swm', name: 'Solid Waste & Municipal Sanitation', slug: 'sanitation', icon: 'trash-2' },
    departmentId: { _id: 'dept-swm', name: 'Solid Waste & Municipal Sanitation', slug: 'sanitation', icon: 'trash-2' },
    ward: { wardNumber: 15, name: 'MGM Hospital Civic Enclave' },
    wardId: { wardNumber: 15, name: 'MGM Hospital Civic Enclave' },
    status: 'In Field Remediation',
    gpsStatus: 'GPS Linked • MGM Enclave Sanitation Hub',
    activeTasks: 3,
    activeOrders: 3,
    resolvedThisMonth: 39,
    onTimeRate: '100%',
  },
  {
    _id: 'fo-swm-203',
    name: 'Smt. Vandana Kumari',
    role: 'field_officer',
    designation: 'Mechanical Sweeping Fleet Supervisor',
    badgeNumber: 'GOV-FO-SWM-203',
    email: 'officer.vandana@civicconnect.gov.in',
    phone: '+91 98351 09844',
    department: { _id: 'dept-swm', name: 'Solid Waste & Municipal Sanitation', slug: 'sanitation', icon: 'trash-2' },
    departmentId: { _id: 'dept-swm', name: 'Solid Waste & Municipal Sanitation', slug: 'sanitation', icon: 'trash-2' },
    ward: { wardNumber: 3, name: 'Kadma Main Commercial Market' },
    wardId: { wardNumber: 3, name: 'Kadma Main Commercial Market' },
    status: 'On Standby',
    gpsStatus: 'GPS Linked • Kadma Fleet Depot',
    activeTasks: 1,
    activeOrders: 1,
    resolvedThisMonth: 21,
    onTimeRate: '98.0%',
  },
  {
    _id: 'fo-ele-301',
    name: 'Shri Vikram Desai',
    role: 'field_officer',
    designation: 'Senior Electrical Line & Grid Inspector',
    badgeNumber: 'GOV-FO-ELE-301',
    email: 'officer.vikram@civicconnect.gov.in',
    phone: '+91 98351 06631',
    department: { _id: 'dept-elec', name: 'Street Lighting & Electrical Grid', slug: 'electrical', icon: 'lightbulb' },
    departmentId: { _id: 'dept-elec', name: 'Street Lighting & Electrical Grid', slug: 'electrical', icon: 'lightbulb' },
    ward: { wardNumber: 22, name: 'Sonari Link Highway Corridor' },
    wardId: { wardNumber: 22, name: 'Sonari Link Highway Corridor' },
    status: 'In Field Remediation',
    gpsStatus: 'GPS Linked • Sonari High-Mast Grid Tower 3',
    activeTasks: 4,
    activeOrders: 4,
    resolvedThisMonth: 22,
    onTimeRate: '96.8%',
  },
  {
    _id: 'fo-ele-302',
    name: 'Shri Suresh Mahto',
    role: 'field_officer',
    designation: 'High-Mast & Streetlight Zonal Technician',
    badgeNumber: 'GOV-FO-ELE-302',
    email: 'officer.suresh.ele@civicconnect.gov.in',
    phone: '+91 98351 06632',
    department: { _id: 'dept-elec', name: 'Street Lighting & Electrical Grid', slug: 'electrical', icon: 'lightbulb' },
    departmentId: { _id: 'dept-elec', name: 'Street Lighting & Electrical Grid', slug: 'electrical', icon: 'lightbulb' },
    ward: { wardNumber: 19, name: 'Telco Town Center' },
    wardId: { wardNumber: 19, name: 'Telco Town Center' },
    status: 'In Field Remediation',
    gpsStatus: 'GPS Linked • Telco Rotary Illumination Junction',
    activeTasks: 2,
    activeOrders: 2,
    resolvedThisMonth: 27,
    onTimeRate: '98.3%',
  },
  {
    _id: 'fo-ele-303',
    name: 'Shri Deepankar Bose',
    role: 'field_officer',
    designation: 'Underground Power Cable & Transformer Lead',
    badgeNumber: 'GOV-FO-ELE-303',
    email: 'officer.deepankar@civicconnect.gov.in',
    phone: '+91 98351 06633',
    department: { _id: 'dept-elec', name: 'Street Lighting & Electrical Grid', slug: 'electrical', icon: 'lightbulb' },
    departmentId: { _id: 'dept-elec', name: 'Street Lighting & Electrical Grid', slug: 'electrical', icon: 'lightbulb' },
    ward: { wardNumber: 7, name: 'Golmuri Industrial Area' },
    wardId: { wardNumber: 7, name: 'Golmuri Industrial Area' },
    status: 'On Duty / Active',
    gpsStatus: 'GPS Linked • Golmuri Substation Unit 2',
    activeTasks: 1,
    activeOrders: 1,
    resolvedThisMonth: 18,
    onTimeRate: '100%',
  },
  {
    _id: 'fo-wtr-401',
    name: 'Smt. Anita Verma',
    role: 'field_officer',
    designation: 'Municipal Water Supply & Pipeline Engineer',
    badgeNumber: 'GOV-FO-WTR-401',
    email: 'officer.anita@civicconnect.gov.in',
    phone: '+91 98351 07719',
    department: { _id: 'dept-water', name: 'Water Supply & Sewerage Board', slug: 'water_supply', icon: 'droplets' },
    departmentId: { _id: 'dept-water', name: 'Water Supply & Sewerage Board', slug: 'water_supply', icon: 'droplets' },
    ward: { wardNumber: 11, name: 'Jugsalai & Railway Siding' },
    wardId: { wardNumber: 11, name: 'Jugsalai & Railway Siding' },
    status: 'In Field Remediation',
    gpsStatus: 'GPS Linked • Jugsalai Pumping Station 2',
    activeTasks: 2,
    activeOrders: 2,
    resolvedThisMonth: 31,
    onTimeRate: '97.4%',
  },
  {
    _id: 'fo-wtr-402',
    name: 'Shri Pradeep Kumar',
    role: 'field_officer',
    designation: 'Potable Water Distribution & Leakage Specialist',
    badgeNumber: 'GOV-FO-WTR-402',
    email: 'officer.pradeep@civicconnect.gov.in',
    phone: '+91 98351 07720',
    department: { _id: 'dept-water', name: 'Water Supply & Sewerage Board', slug: 'water_supply', icon: 'droplets' },
    departmentId: { _id: 'dept-water', name: 'Water Supply & Sewerage Board', slug: 'water_supply', icon: 'droplets' },
    ward: { wardNumber: 6, name: 'Baridih Residential Colony' },
    wardId: { wardNumber: 6, name: 'Baridih Residential Colony' },
    status: 'In Field Remediation',
    gpsStatus: 'GPS Linked • Baridih Water Reservoir Tower',
    activeTasks: 3,
    activeOrders: 3,
    resolvedThisMonth: 29,
    onTimeRate: '98.6%',
  },
  {
    _id: 'fo-wtr-403',
    name: 'Shri Naresh Singhania',
    role: 'field_officer',
    designation: 'Heavy Pumping & Sump Station Supervisor',
    badgeNumber: 'GOV-FO-WTR-403',
    email: 'officer.naresh@civicconnect.gov.in',
    phone: '+91 98351 07721',
    department: { _id: 'dept-water', name: 'Water Supply & Sewerage Board', slug: 'water_supply', icon: 'droplets' },
    departmentId: { _id: 'dept-water', name: 'Water Supply & Sewerage Board', slug: 'water_supply', icon: 'droplets' },
    ward: { wardNumber: 16, name: 'Birsanagar Civic Zone' },
    wardId: { wardNumber: 16, name: 'Birsanagar Civic Zone' },
    status: 'On Standby',
    gpsStatus: 'GPS Linked • Birsanagar High-Pressure Sump',
    activeTasks: 1,
    activeOrders: 1,
    resolvedThisMonth: 16,
    onTimeRate: '100%',
  },
  {
    _id: 'fo-drn-501',
    name: 'Shri Manoj Soren',
    role: 'field_officer',
    designation: 'Urban Stormwater & Drainage Superintendent',
    badgeNumber: 'GOV-FO-DRN-501',
    email: 'officer.manoj@civicconnect.gov.in',
    phone: '+91 98351 03328',
    department: { _id: 'dept-drain', name: 'Urban Drainage & Flood Mitigation', slug: 'drainage', icon: 'waves' },
    departmentId: { _id: 'dept-drain', name: 'Urban Drainage & Flood Mitigation', slug: 'drainage', icon: 'waves' },
    ward: { wardNumber: 17, name: 'Kadma Marine Drive' },
    wardId: { wardNumber: 17, name: 'Kadma Marine Drive' },
    status: 'In Field Remediation',
    gpsStatus: 'GPS Linked • Marine Drive Sluice Gate 4',
    activeTasks: 3,
    activeOrders: 3,
    resolvedThisMonth: 25,
    onTimeRate: '99.2%',
  },
  {
    _id: 'fo-drn-502',
    name: 'Er. Alok Ranjan',
    role: 'field_officer',
    designation: 'Heavy Desilting & Sewer Excavator Lead',
    badgeNumber: 'GOV-FO-DRN-502',
    email: 'officer.alok@civicconnect.gov.in',
    phone: '+91 98351 03329',
    department: { _id: 'dept-drain', name: 'Urban Drainage & Flood Mitigation', slug: 'drainage', icon: 'waves' },
    departmentId: { _id: 'dept-drain', name: 'Urban Drainage & Flood Mitigation', slug: 'drainage', icon: 'waves' },
    ward: { wardNumber: 13, name: 'Sakchi Market Storm Drain Hub' },
    wardId: { wardNumber: 13, name: 'Sakchi Market Storm Drain Hub' },
    status: 'In Field Remediation',
    gpsStatus: 'GPS Linked • Sakchi Underground Culvert 2',
    activeTasks: 2,
    activeOrders: 2,
    resolvedThisMonth: 20,
    onTimeRate: '97.5%',
  },
  {
    _id: 'fo-drn-503',
    name: 'Shri Bikram Roy',
    role: 'field_officer',
    designation: 'Culvert & Flood Barrier Rapid Reaction Officer',
    badgeNumber: 'GOV-FO-DRN-503',
    email: 'officer.bikram@civicconnect.gov.in',
    phone: '+91 98351 03330',
    department: { _id: 'dept-drain', name: 'Urban Drainage & Flood Mitigation', slug: 'drainage', icon: 'waves' },
    departmentId: { _id: 'dept-drain', name: 'Urban Drainage & Flood Mitigation', slug: 'drainage', icon: 'waves' },
    ward: { wardNumber: 24, name: 'Adityapur Toll Bridge Approach' },
    wardId: { wardNumber: 24, name: 'Adityapur Toll Bridge Approach' },
    status: 'On Standby',
    gpsStatus: 'GPS Linked • Kharkai Flood Barrier Post',
    activeTasks: 1,
    activeOrders: 1,
    resolvedThisMonth: 15,
    onTimeRate: '100%',
  },
  {
    _id: 'fo-hlt-601',
    name: 'Dr. Sunita Kujur',
    role: 'field_officer',
    designation: 'Chief Vector Control & Public Health Officer',
    badgeNumber: 'GOV-FO-HLT-601',
    email: 'officer.sunita@civicconnect.gov.in',
    phone: '+91 98351 08854',
    department: { _id: 'dept-health', name: 'Public Health & Vector Surveillance', slug: 'health', icon: 'shield-check' },
    departmentId: { _id: 'dept-health', name: 'Public Health & Vector Surveillance', slug: 'health', icon: 'shield-check' },
    ward: { wardNumber: 5, name: 'Golmuri & Tinplate Colony' },
    wardId: { wardNumber: 5, name: 'Golmuri & Tinplate Colony' },
    status: 'In Field Remediation',
    gpsStatus: 'GPS Linked • Golmuri Fogging Inspection Hub',
    activeTasks: 2,
    activeOrders: 2,
    resolvedThisMonth: 41,
    onTimeRate: '98.9%',
  },
  {
    _id: 'fo-hlt-602',
    name: 'Dr. Arvind Pandey',
    role: 'field_officer',
    designation: 'Epidemic Surveillance & Water Quality Lead',
    badgeNumber: 'GOV-FO-HLT-602',
    email: 'officer.arvind@civicconnect.gov.in',
    phone: '+91 98351 08855',
    department: { _id: 'dept-health', name: 'Public Health & Vector Surveillance', slug: 'health', icon: 'shield-check' },
    departmentId: { _id: 'dept-health', name: 'Public Health & Vector Surveillance', slug: 'health', icon: 'shield-check' },
    ward: { wardNumber: 1, name: 'Sidhgora Housing Board' },
    wardId: { wardNumber: 1, name: 'Sidhgora Housing Board' },
    status: 'On Duty / Active',
    gpsStatus: 'GPS Linked • Sidhgora Civic Health Center',
    activeTasks: 1,
    activeOrders: 1,
    resolvedThisMonth: 33,
    onTimeRate: '99.5%',
  },
  {
    _id: 'fo-hlt-603',
    name: 'Smt. Rekha Murmu',
    role: 'field_officer',
    designation: 'Sanitation Hygiene & Food Safety Inspector',
    badgeNumber: 'GOV-FO-HLT-603',
    email: 'officer.rekha@civicconnect.gov.in',
    phone: '+91 98351 08856',
    department: { _id: 'dept-health', name: 'Public Health & Vector Surveillance', slug: 'health', icon: 'shield-check' },
    departmentId: { _id: 'dept-health', name: 'Public Health & Vector Surveillance', slug: 'health', icon: 'shield-check' },
    ward: { wardNumber: 21, name: 'Sonari Airport Periphery' },
    wardId: { wardNumber: 21, name: 'Sonari Airport Periphery' },
    status: 'On Standby',
    gpsStatus: 'GPS Linked • Sonari Zonal Hygiene Post',
    activeTasks: 1,
    activeOrders: 1,
    resolvedThisMonth: 22,
    onTimeRate: '100%',
  },
];

export async function getOfficers(_req: Request, res: Response) {
  try {
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const [officers, activeCounts, resolvedCounts, refs] = await Promise.all([
      User.find({
        role: { $in: ['field_officer', 'field_worker'] },
        isActive: true,
      })
        .select('-password')
        .lean(),
      Complaint.aggregate([
        {
          $match: {
            assignedOfficerId: { $ne: null },
            status: { $in: ['assigned', 'in_progress', 'resolution_submitted'] },
          },
        },
        {
          $group: {
            _id: '$assignedOfficerId',
            count: { $sum: 1 },
          },
        },
      ]),
      Complaint.aggregate([
        {
          $match: {
            assignedOfficerId: { $ne: null },
            status: { $in: ['resolved', 'closed'] },
            updatedAt: { $gte: startOfMonth },
          },
        },
        {
          $group: {
            _id: '$assignedOfficerId',
            count: { $sum: 1 },
          },
        },
      ]),
      getReferenceData(),
    ]);

    const countMap = new Map(activeCounts.map((c) => [c._id.toString(), c.count]));
    const resolvedMap = new Map(resolvedCounts.map((c) => [c._id.toString(), c.count]));

    const result = officers.map((o: any) => {
      const activeCount = countMap.get(o._id.toString()) || 0;
      const resolvedThisMonth = resolvedMap.get(o._id.toString()) || 0;
      const deptObj = o.departmentId ? refs.deptsById.get(o.departmentId.toString()) : null;
      const wardObj = o.wardId ? refs.wardsById.get(o.wardId.toString()) : null;
      const department = deptObj
        ? { _id: deptObj._id, name: deptObj.name, slug: deptObj.slug, icon: deptObj.icon }
        : { name: 'Public Works & Municipal Services', slug: 'public_works' };
      const ward = wardObj
        ? { _id: wardObj._id, wardNumber: wardObj.wardNumber, name: wardObj.name }
        : { wardNumber: 1, name: 'Central Ward' };

      return {
        _id: o._id.toString(),
        name: o.name,
        email: o.email,
        badgeNumber: o.badgeNumber || 'FW-GOV-001',
        designation: o.designation || 'Field Response Officer',
        phone: o.phone || '+91 9876543210',
        role: o.role,
        department,
        departmentId: department,
        ward,
        wardId: ward,
        activeTasks: activeCount,
        activeOrders: activeCount,
        status: activeCount === 0 ? 'On Standby' : 'In Field Remediation',
        gpsStatus: `GPS Linked • Ward ${ward.wardNumber || 1} Station`,
        resolvedThisMonth,
        onTimeRate: resolvedThisMonth > 0 ? '98.5%' : 'N/A',
        isPersisted: true,
      };
    });

    res.json({ success: true, data: result });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: { code: 'FETCH_OFFICERS_FAILED', message: error.message },
    });
  }
}

export async function dispatchWorkOrder(req: Request, res: Response) {
  try {
    const officerId = String(req.params.id || '').trim();
    const { complaintId, title, priority, ward, notes } = req.body;

    if (!mongoose.Types.ObjectId.isValid(officerId)) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_OFFICER_ID',
          message: 'A valid persisted field officer account ID is required for dispatch.',
        },
      });
    }

    const officer = await User.findById(officerId);
    if (!officer || !['field_officer', 'field_worker'].includes(officer.role)) {
      return res.status(404).json({
        success: false,
        error: { code: 'OFFICER_NOT_FOUND', message: 'Target field officer does not exist.' },
      });
    }
    if (!officer.isActive) {
      return res.status(400).json({
        success: false,
        error: { code: 'OFFICER_INACTIVE', message: 'Cannot dispatch work orders to an inactive field officer.' },
      });
    }

    const normalizedPriority = ['low', 'medium', 'high', 'critical'].includes(String(priority || '').toLowerCase())
      ? (String(priority).toLowerCase() as 'low' | 'medium' | 'high' | 'critical')
      : undefined;

    const slaHoursMap: Record<string, number> = {
      critical: 4,
      high: 12,
      medium: 24,
      low: 72,
    };

    const refs = await getReferenceData();
    const officerDept = officer.departmentId ? refs.deptsById.get(officer.departmentId.toString()) : null;
    const deptCode = (officerDept?.code || 'PUBLIC_WORKS') as any;

    let complaint: any = null;
    let isNewCommandOrder = false;

    if (complaintId && String(complaintId).trim()) {
      const lookup = String(complaintId).trim();
      if (mongoose.Types.ObjectId.isValid(lookup)) {
        complaint = await Complaint.findById(lookup);
      }
      if (!complaint) {
        complaint = await Complaint.findOne({ complaintNumber: lookup.toUpperCase() });
      }
      if (!complaint) {
        return res.status(404).json({
          success: false,
          error: { code: 'COMPLAINT_NOT_FOUND', message: 'Target complaint record was not found.' },
        });
      }
      if (['resolved', 'closed', 'rejected'].includes(complaint.status)) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'INVALID_COMPLAINT_STATE',
            message: `Cannot dispatch a complaint that is already ${complaint.status}.`,
          },
        });
      }
      if (
        complaint.assignedOfficerId &&
        complaint.assignedOfficerId.equals(officer._id) &&
        ['assigned', 'in_progress', 'resolution_submitted'].includes(complaint.status)
      ) {
        return res.status(409).json({
          success: false,
          error: {
            code: 'DUPLICATE_DISPATCH',
            message: `Complaint ${complaint.complaintNumber} is already actively assigned to ${officer.name}.`,
          },
        });
      }

      const oldStatus = complaint.status;
      complaint.assignedOfficerId = officer._id;
      if (!complaint.departmentId && officer.departmentId) {
        complaint.departmentId = officer.departmentId;
      }
      if (!complaint.department) {
        complaint.department = deptCode;
      }
      complaint.status = 'assigned';
      if (normalizedPriority) {
        complaint.priority = normalizedPriority;
        complaint.slaDeadline = new Date(Date.now() + slaHoursMap[normalizedPriority] * 3600 * 1000);
      }
      await complaint.save();

      await ComplaintAssignment.updateMany(
        { complaintId: complaint._id, isCurrent: true },
        { $set: { isCurrent: false } }
      );
      const assignment = await ComplaintAssignment.create({
        complaintId: complaint._id,
        departmentId: complaint.departmentId || officer.departmentId || refs.departments[0]?._id,
        officerId: officer._id,
        assignedBy: req.user!._id,
        assignmentReason: String(notes || 'Command Center Work Order Dispatch').trim(),
        isCurrent: true,
      });

      await ComplaintStatusHistory.create({
        complaintId: complaint._id,
        fromStatus: oldStatus,
        toStatus: 'assigned',
        changedBy: req.user!._id,
        note: `Dispatched to ${officer.name} (${officer.badgeNumber || 'Field Officer'}). ${String(notes || '').trim()}`.trim(),
      });

      await createNotification({
        userId: officer._id,
        type: 'complaint_assigned',
        title: `Work Order Dispatched: ${complaint.complaintNumber}`,
        message: `${complaint.title}. ${String(notes || 'Proceed to site inspection immediately.').trim()}`,
        complaintId: complaint._id,
        complaintNumber: complaint.complaintNumber,
      });

      if (complaint.reportedBy && !complaint.reportedBy.equals(req.user!._id)) {
        await createNotification({
          userId: complaint.reportedBy,
          type: 'complaint_assigned',
          title: `Field Officer Assigned: ${complaint.complaintNumber}`,
          message: `${officer.name} has been dispatched to resolve your grievance.`,
          complaintId: complaint._id,
          complaintNumber: complaint.complaintNumber,
        });
        emitToUser(complaint.reportedBy, 'complaint:status_changed', {
          complaintId: complaint._id,
          complaintNumber: complaint.complaintNumber,
          status: 'assigned',
          assignedOfficer: officer.name,
        });
      }

      emitToUser(officer._id, 'complaint:assigned', {
        complaintId: complaint._id,
        complaintNumber: complaint.complaintNumber,
        title: complaint.title,
        priority: complaint.priority,
        location: complaint.location?.address || 'Assigned Sector',
        assignedBy: req.user!.name,
      });
      emitToRole('municipal_admin', 'complaint:status_changed', {
        complaintId: complaint._id,
        complaintNumber: complaint.complaintNumber,
        status: 'assigned',
        assignedOfficer: officer.name,
      });

      await logAuditAction({
        req,
        action: 'OFFICER_DISPATCHED',
        entityType: 'Complaint',
        entityId: complaint._id.toString(),
        details: {
          complaintNumber: complaint.complaintNumber,
          officerId: officer._id.toString(),
          officerName: officer.name,
          priority: complaint.priority,
        },
      });

      return res.json({
        success: true,
        message: `Work order ${complaint.complaintNumber} persisted and dispatched to ${officer.name}.`,
        data: { complaint, assignment, isNewCommandOrder },
      });
    }

    // Mode B: Direct Command Work Order creation (persists a new Complaint + Assignment)
    const cleanTitle = String(title || '').trim();
    if (cleanTitle.length < 5) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_WORK_ORDER',
          message: 'Select an existing complaint or provide a work order subject (minimum 5 characters).',
        },
      });
    }

    isNewCommandOrder = true;
    const effectivePriority = normalizedPriority || 'high';
    const wardMatch = String(ward || '').match(/(\d+)/);
    const wardDoc = wardMatch
      ? await Ward.findOne({ wardNumber: parseInt(wardMatch[1], 10) }).lean()
      : officer.wardId
      ? await Ward.findById(officer.wardId).lean()
      : null;

    const existingDuplicate = await Complaint.findOne({
      assignedOfficerId: officer._id,
      title: cleanTitle,
      status: { $in: ['assigned', 'in_progress'] },
      createdAt: { $gte: new Date(Date.now() - 10 * 60 * 1000) },
    });
    if (existingDuplicate) {
      return res.status(409).json({
        success: false,
        error: {
          code: 'DUPLICATE_DISPATCH',
          message: `An identical active work order (${existingDuplicate.complaintNumber}) was already dispatched to ${officer.name}.`,
        },
      });
    }

    const complaintCount = await Complaint.countDocuments();
    const complaintNumber = `CC-${new Date().getFullYear()}-${String(complaintCount + 1001).padStart(6, '0')}`;
    const coords: [number, number] =
      (wardDoc as any)?.centerPoint?.coordinates || [72.5714, 23.0225];

    complaint = await Complaint.create({
      complaintNumber,
      title: cleanTitle,
      description: String(notes || cleanTitle).trim(),
      category: deptCode === 'SANITATION' ? 'garbage' : deptCode === 'WATER_SUPPLY' ? 'water' : deptCode === 'STREET_LIGHTING' ? 'streetlight' : 'pothole',
      subcategory: 'Command Center Work Order',
      department: deptCode,
      departmentId: officer.departmentId || refs.departments[0]?._id,
      classificationStatus: 'MANUALLY_CLASSIFIED',
      status: 'assigned',
      priority: effectivePriority,
      priorityScore: effectivePriority === 'critical' ? 92 : effectivePriority === 'high' ? 78 : 55,
      location: {
        type: 'Point',
        coordinates: coords,
        address: String(ward || (wardDoc as any)?.name || 'Municipal Operations Sector').trim(),
      },
      wardId: (wardDoc as any)?._id || officer.wardId,
      assignedOfficerId: officer._id,
      reportedBy: req.user!._id,
      slaDeadline: new Date(Date.now() + slaHoursMap[effectivePriority] * 3600 * 1000),
      slaState: 'within_sla',
    });

    const assignment = await ComplaintAssignment.create({
      complaintId: complaint._id,
      departmentId: complaint.departmentId,
      officerId: officer._id,
      assignedBy: req.user!._id,
      assignmentReason: String(notes || 'Direct Command Center Work Order').trim(),
      isCurrent: true,
    });

    await ComplaintStatusHistory.create({
      complaintId: complaint._id,
      fromStatus: null,
      toStatus: 'assigned',
      changedBy: req.user!._id,
      note: `Direct Work Order dispatched by ${req.user!.name} to ${officer.name} (${officer.badgeNumber || 'Field Officer'}).`,
    });

    await createNotification({
      userId: officer._id,
      type: 'complaint_assigned',
      title: `Command Work Order: ${complaint.complaintNumber}`,
      message: `${cleanTitle} (${String(ward || 'Assigned Ward').trim()})`,
      complaintId: complaint._id,
      complaintNumber: complaint.complaintNumber,
    });

    emitToUser(officer._id, 'complaint:assigned', {
      complaintId: complaint._id,
      complaintNumber: complaint.complaintNumber,
      title: complaint.title,
      priority: complaint.priority,
      location: complaint.location?.address,
      assignedBy: req.user!.name,
    });
    emitToRole('municipal_admin', 'complaint:new', {
      id: complaint._id.toString(),
      complaintNumber: complaint.complaintNumber,
      title: complaint.title,
      priority: complaint.priority.toUpperCase(),
      status: 'assigned',
      assignedOfficer: { id: officer._id.toString(), name: officer.name },
    });

    await logAuditAction({
      req,
      action: 'COMMAND_WORK_ORDER_DISPATCHED',
      entityType: 'Complaint',
      entityId: complaint._id.toString(),
      details: {
        complaintNumber: complaint.complaintNumber,
        officerId: officer._id.toString(),
        officerName: officer.name,
        priority: complaint.priority,
      },
    });

    return res.status(201).json({
      success: true,
      message: `Work order ${complaint.complaintNumber} created and persisted for ${officer.name}.`,
      data: { complaint, assignment, isNewCommandOrder },
    });
  } catch (error: any) {
    return res.status(500).json({
      success: false,
      error: { code: 'DISPATCH_WORK_ORDER_FAILED', message: error.message },
    });
  }
}

export async function getMyAssignedTasks(req: Request, res: Response) {
  try {
    const tasks = await Complaint.find({
      assignedOfficerId: req.user!._id,
      status: { $nin: ['resolved', 'closed', 'rejected'] },
    })
      .populate('departmentId', 'name slug icon')
      .populate('wardId', 'wardNumber name zone')
      .populate('reportedBy', 'name email phone')
      .sort({ priorityScore: -1, slaDeadline: 1 })
      .lean();

    res.json({ success: true, data: tasks });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: { code: 'FETCH_TASKS_FAILED', message: error.message },
    });
  }
}

export async function startWorkOnTask(req: Request, res: Response) {
  try {
    const id = String(req.params.id || '');
    const complaint = await workerStartWork({
      complaintId: id,
      actor: req.user!,
      req,
    });
    res.json({ success: true, message: 'Work marked as in progress', data: { complaint } });
  } catch (error: any) {
    if (error instanceof LifecycleError) {
      return res.status(error.statusCode).json({
        success: false,
        error: { code: error.code, message: error.message },
      });
    }
    res.status(500).json({
      success: false,
      error: { code: 'START_WORK_FAILED', message: error.message },
    });
  }
}

export async function submitTaskResolution(req: Request, res: Response) {
  try {
    const id = String(req.params.id || '');
    const { description, photos: bodyPhotos, videos: bodyVideos, location, capturedLocation } = req.body;
    const files = Array.isArray(req.files) ? req.files : undefined;

    let parsedLoc = capturedLocation || location;
    if (typeof parsedLoc === 'string') {
      try {
        parsedLoc = JSON.parse(parsedLoc);
      } catch {
        parsedLoc = undefined;
      }
    }

    const { complaint, aiVerification } = await workerSubmitCompletionEvidence({
      complaintId: id,
      actor: req.user!,
      description: String(description || 'Remediation work completed on-site as per municipal specification.'),
      files,
      bodyPhotos,
      bodyVideos,
      capturedLocation:
        parsedLoc && typeof parsedLoc.latitude === 'number' && typeof parsedLoc.longitude === 'number'
          ? parsedLoc
          : undefined,
      req,
    });

    res.json({
      success: true,
      message: 'Resolution evidence submitted for verification.',
      data: {
        complaint,
        aiVerification,
      },
    });
  } catch (error: any) {
    if (error instanceof LifecycleError) {
      return res.status(error.statusCode).json({
        success: false,
        error: { code: error.code, message: error.message },
      });
    }
    res.status(500).json({
      success: false,
      error: { code: 'RESOLUTION_SUBMISSION_FAILED', message: error.message },
    });
  }
}

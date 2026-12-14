import { Router, Request, Response } from 'express';

const router = Router();

// In-memory mock requests for Bangladesh blood network
export const requestsStore = [
  {
    id: 'req-1',
    patientName: 'Abdul Karim',
    bloodGroup: 'O_POSITIVE',
    unitsNeeded: 2,
    hospitalName: 'Dhaka Medical College Hospital',
    district: 'Dhaka',
    upazila: 'Ramna',
    contactPhone: '01712345678',
    neededBy: '2026-12-20T10:00:00.000Z',
    status: 'PENDING',
    createdAt: new Date().toISOString(),
  },
];

// Get all blood requests
router.get('/', (req: Request, res: Response) => {
  const { bloodGroup, district, status } = req.query;
  let filtered = requestsStore;

  if (bloodGroup) {
    filtered = filtered.filter((r) => r.bloodGroup === (bloodGroup as string).toUpperCase());
  }
  if (district) {
    filtered = filtered.filter((r) => r.district.toLowerCase() === (district as string).toLowerCase());
  }
  if (status) {
    filtered = filtered.filter((r) => r.status === (status as string).toUpperCase());
  }

  res.status(200).json({ count: filtered.length, requests: filtered });
});

// Create a new blood request
router.post('/', (req: Request, res: Response) => {
  const { patientName, bloodGroup, unitsNeeded, hospitalName, district, upazila, contactPhone, neededBy } = req.body;

  if (!patientName || !bloodGroup || !hospitalName || !district || !contactPhone) {
    return res.status(400).json({ message: 'Please provide all required fields for the blood request' });
  }

  const newRequest = {
    id: `req-${requestsStore.length + 1}`,
    patientName,
    bloodGroup: bloodGroup.toUpperCase(),
    unitsNeeded: unitsNeeded || 1,
    hospitalName,
    district,
    upazila: upazila || '',
    contactPhone,
    neededBy: neededBy || new Date().toISOString(),
    status: 'PENDING',
    createdAt: new Date().toISOString(),
  };

  requestsStore.push(newRequest);
  res.status(201).json({ message: 'Blood request created successfully', request: newRequest });
});

export default router;

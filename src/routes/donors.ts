import { Router, Request, Response } from 'express';

const router = Router();

// Mock store for production/scaling demonstration when DB is offline
export const donorsStore = [
  {
    id: '1',
    name: 'Rahim Ahmed',
    phone: '01711111111',
    bloodGroup: 'O_POSITIVE',
    district: 'Dhaka',
    upazila: 'Dhanmondi',
    isAvailable: true,
  },
  {
    id: '2',
    name: 'Karim Chowdhury',
    phone: '01822222222',
    bloodGroup: 'A_POSITIVE',
    district: 'Chittagong',
    upazila: 'Panchlaish',
    isAvailable: true,
  },
];

// Get/Search Donors Endpoint
router.get('/', (req: Request, res: Response) => {
  const { bloodGroup, district, upazila, isAvailable } = req.query;

  let filtered = donorsStore;

  if (bloodGroup) {
    filtered = filtered.filter((d) => d.bloodGroup === (bloodGroup as string).toUpperCase());
  }

  if (district) {
    filtered = filtered.filter((d) => d.district.toLowerCase() === (district as string).toLowerCase());
  }

  if (upazila) {
    filtered = filtered.filter((d) => d.upazila.toLowerCase() === (upazila as string).toLowerCase());
  }

  if (isAvailable !== undefined) {
    const available = isAvailable === 'true';
    filtered = filtered.filter((d) => d.isAvailable === available);
  }

  res.status(200).json({ count: filtered.length, donors: filtered });
});

export default router;

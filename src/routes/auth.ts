import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const router = Router();

// In-memory mock database for initial setup/testing
const users: any[] = [];
const JWT_SECRET = process.env.JWT_SECRET || 'roktodan_super_secret_key';

// Register Endpoint
router.post('/register', async (req: Request, res: Response) => {
  try {
    const { name, email, password, phone, bloodGroup } = req.body;

    if (!name || !email || !password || !bloodGroup) {
      return res.status(400).json({ message: 'Please fill in all required fields' });
    }

    const existingUser = users.find((u) => u.email === email);
    if (existingUser) {
      return res.status(400).json({ message: 'User already exists with this email' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const newUser = {
      id: (users.length + 1).toString(),
      name,
      email,
      password: hashedPassword,
      phone,
      bloodGroup,
      role: 'DONOR',
      createdAt: new Date().toISOString(),
    };

    users.push(newUser);

    const token = jwt.sign({ userId: newUser.id, role: newUser.role }, JWT_SECRET, { expiresIn: '7d' });

    const { password: _, ...userWithoutPassword } = newUser;
    return res.status(201).json({ token, user: userWithoutPassword });
  } catch (error) {
    return res.status(500).json({ message: 'Server error during registration' });
  }
});

// Login Endpoint
router.post('/login', async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }

    const user = users.find((u) => u.email === email);
    if (!user) {
      return res.status(400).json({ message: 'Invalid credentials' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(400).json({ message: 'Invalid credentials' });
    }

    const token = jwt.sign({ userId: user.id, role: user.role }, JWT_SECRET, { expiresIn: '7d' });

    const { password: _, ...userWithoutPassword } = user;
    return res.status(200).json({ token, user: userWithoutPassword });
  } catch (error) {
    return res.status(500).json({ message: 'Server error during login' });
  }
});

export default router;

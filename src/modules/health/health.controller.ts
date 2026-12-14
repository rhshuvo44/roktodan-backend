import { Request, Response } from 'express';

export class HealthController {
  public static check(req: Request, res: Response) {
    res.status(200).json({
      status: 'OK',
      message: 'RoktoDan Backend API is operational',
      timestamp: new Date().toISOString(),
    });
  }
}

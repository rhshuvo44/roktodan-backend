import request from 'supertest';
import app from '../src/app';

describe('Blood Requests Endpoints', () => {
  const testRequest = {
    patientName: 'Rafiq Ahmed',
    bloodGroup: 'A_POSITIVE',
    unitsNeeded: 1,
    hospitalName: 'Apollo Hospitals Dhaka',
    district: 'Dhaka',
    upazila: 'Gulshan',
    contactPhone: '01811223344',
  };

  it('should successfully create a new blood request', async () => {
    const res = await request(app).post('/api/requests').send(testRequest);

    expect(res.statusCode).toEqual(201);
    expect(res.body).toHaveProperty('message');
    expect(res.body.request).toHaveProperty('patientName', testRequest.patientName);
    expect(res.body.request).toHaveProperty('bloodGroup', testRequest.bloodGroup);
  });

  it('should retrieve all active blood requests', async () => {
    const res = await request(app).get('/api/requests');

    expect(res.statusCode).toEqual(200);
    expect(res.body).toHaveProperty('count');
    expect(res.body.requests.length).toBeGreaterThan(0);
  });
});

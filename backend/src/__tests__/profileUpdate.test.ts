import { Request, Response } from 'express';

const mockSave = jest.fn().mockResolvedValue(true);
const mockFindById = jest.fn();
const mockInvalidateUserCache = jest.fn();
const mockLogAuditAction = jest.fn().mockResolvedValue(undefined);
const mockUploadFile = jest.fn();
const mockDeleteFile = jest.fn().mockResolvedValue(true);

jest.mock('../models/User', () => ({
  User: {
    findById: (...args: any[]) => mockFindById(...args),
  },
}));

jest.mock('../models/EmailOtpVerification', () => ({
  EmailOtpVerification: {},
}));

jest.mock('../middleware/auth', () => ({
  invalidateUserCache: (...args: any[]) => mockInvalidateUserCache(...args),
}));

jest.mock('../middleware/audit', () => ({
  logAuditAction: (...args: any[]) => mockLogAuditAction(...args),
}));

jest.mock('../services/storage/storageService', () => ({
  storageService: {
    uploadFile: (...args: any[]) => mockUploadFile(...args),
    deleteFile: (...args: any[]) => mockDeleteFile(...args),
  },
}));

import { updateProfile } from '../controllers/authController';

function createMockResponse() {
  const res: any = {
    statusCode: 200,
    payload: null,
  };
  res.status = jest.fn((code: number) => {
    res.statusCode = code;
    return res;
  });
  res.json = jest.fn((body: any) => {
    res.payload = body;
    return res;
  });
  return res as Response & { statusCode: number; payload: any };
}

function makeFakeJpegBuffer(): Buffer {
  const buf = Buffer.alloc(128, 0);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xe0;
  return buf;
}

describe('Profile DP & Multilingual Profile Update Controller', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('uploads a valid JPEG DP, updates profile fields + preferredLanguage, and returns updated user', async () => {
    const mockUserDoc: any = {
      _id: '65f1a2b3c4d5e6f7a8b9c0d1',
      name: 'Krish Bhingradiya',
      email: 'citizen.rahul@example.com',
      role: 'citizen',
      phone: '7861079164',
      avatar: '/uploads/old-avatar.jpg',
      save: mockSave,
    };

    const populatedDoc = {
      ...mockUserDoc,
      name: 'Krish Bhingradiya Updated',
      address: 'Swaraj Heights, Surat',
      city: 'Surat',
      pincode: '395004',
      preferredLanguage: 'gu',
      avatar: '/uploads/new-dp-123.jpg',
    };

    mockFindById
      .mockResolvedValueOnce(mockUserDoc)
      .mockReturnValueOnce({
        populate: jest.fn().mockReturnValue({
          populate: jest.fn().mockResolvedValue(populatedDoc),
        }),
      });

    mockUploadFile.mockResolvedValue({
      url: '/uploads/new-dp-123.jpg',
      publicId: 'new-dp-123.jpg',
      provider: 'local',
    });

    const req = {
      user: { _id: '65f1a2b3c4d5e6f7a8b9c0d1' },
      body: {
        name: 'Krish Bhingradiya Updated',
        phone: '9876543210',
        address: 'Swaraj Heights, Surat',
        city: 'Surat',
        pincode: '395004',
        preferredLanguage: 'gu',
      },
      file: {
        buffer: makeFakeJpegBuffer(),
        originalname: 'profile-dp.jpg',
        mimetype: 'image/jpeg',
        size: 128,
      },
    } as unknown as Request;

    const res = createMockResponse();
    await updateProfile(req, res);

    expect(res.statusCode).toBe(200);
    expect(mockUploadFile).toHaveBeenCalledTimes(1);
    expect(mockDeleteFile).toHaveBeenCalledWith('/uploads/old-avatar.jpg');
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(mockInvalidateUserCache).toHaveBeenCalledWith('65f1a2b3c4d5e6f7a8b9c0d1');
    expect(res.payload.success).toBe(true);
    expect(res.payload.data.user.avatar).toBe('/uploads/new-dp-123.jpg');
    expect(res.payload.data.user.preferredLanguage).toBe('gu');
    expect(res.payload.data.user.address).toBe('Swaraj Heights, Surat');
  });

  it('rejects a corrupt/spoofed DP file using binary magic-byte validation', async () => {
    const mockUserDoc: any = {
      _id: '65f1a2b3c4d5e6f7a8b9c0d1',
      name: 'Krish Bhingradiya',
      save: mockSave,
    };
    mockFindById.mockResolvedValueOnce(mockUserDoc);

    const fakeExecutableBuffer = Buffer.from('MZ' + '0'.repeat(120), 'utf8');
    const req = {
      user: { _id: '65f1a2b3c4d5e6f7a8b9c0d1' },
      body: { name: 'Krish Bhingradiya' },
      file: {
        buffer: fakeExecutableBuffer,
        originalname: 'bad.jpg',
        mimetype: 'image/jpeg',
        size: fakeExecutableBuffer.length,
      },
    } as unknown as Request;

    const res = createMockResponse();
    await updateProfile(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.payload.success).toBe(false);
    expect(mockUploadFile).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('supports removing an existing DP cleanly', async () => {
    const mockUserDoc: any = {
      _id: '65f1a2b3c4d5e6f7a8b9c0d1',
      name: 'Krish Bhingradiya',
      avatar: '/uploads/existing-dp.png',
      save: mockSave,
    };

    mockFindById
      .mockResolvedValueOnce(mockUserDoc)
      .mockReturnValueOnce({
        populate: jest.fn().mockReturnValue({
          populate: jest.fn().mockResolvedValue({ ...mockUserDoc, avatar: undefined }),
        }),
      });

    const req = {
      user: { _id: '65f1a2b3c4d5e6f7a8b9c0d1' },
      body: { removeAvatar: 'true' },
    } as unknown as Request;

    const res = createMockResponse();
    await updateProfile(req, res);

    expect(res.statusCode).toBe(200);
    expect(mockUserDoc.avatar).toBeUndefined();
    expect(mockDeleteFile).toHaveBeenCalledWith('/uploads/existing-dp.png');
    expect(res.payload.data.user.avatar).toBeUndefined();
  });
});

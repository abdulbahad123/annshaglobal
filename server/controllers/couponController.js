import Coupon from '../models/Coupon.js';
import Order from '../models/Order.js';
import { dbStore, isMongoConnected } from '../services/dbStore.js';

const getDefaultCouponsSeed = () => [
  {
    _id: 'cp_new100',
    code: 'NEW100',
    badge: 'WELCOME',
    offerText: 'Offer 🎁',
    title: 'Flat ₹100 OFF',
    subtitle: 'For New Customers Only',
    discountType: 'fixed',
    discount: 100,
    minPurchaseAmount: 499,
    firstOrderOnly: true,
    startDate: new Date().toISOString(),
    endDate: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString(),
    isActive: true,
    usageLimit: 1000,
    usedCount: 0,
    createdAt: new Date().toISOString()
  },
  {
    _id: 'cp_diwali200',
    code: 'DIWALI200',
    badge: 'DIWALI',
    offerText: 'Offer 💥',
    title: 'Flat 200Rs OFF',
    subtitle: 'For All Orders Above ₹1499',
    discountType: 'fixed',
    discount: 200,
    minPurchaseAmount: 1499,
    firstOrderOnly: false,
    startDate: new Date().toISOString(),
    endDate: new Date(Date.now() + 45 * 24 * 60 * 60 * 1000).toISOString(),
    isActive: true,
    usageLimit: 1000,
    usedCount: 0,
    createdAt: new Date().toISOString()
  },
  {
    _id: 'cp_save100',
    code: 'SAVE100',
    badge: 'SPECIAL',
    offerText: 'Offer ⚡',
    title: 'Flat ₹100 OFF',
    subtitle: 'On Orders Above ₹999',
    discountType: 'fixed',
    discount: 100,
    minPurchaseAmount: 999,
    firstOrderOnly: false,
    startDate: new Date().toISOString(),
    endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    isActive: true,
    usageLimit: 1000,
    usedCount: 0,
    createdAt: new Date().toISOString()
  }
];

const readLocalCoupons = () => {
  const existing = dbStore.read('coupons');
  if (!Array.isArray(existing) || existing.length === 0) {
    const seed = getDefaultCouponsSeed();
    dbStore.write('coupons', seed);
    return seed;
  }
  return existing;
};

const validateLocalCoupon = (coupon, cartTotal, isFirstOrder) => {
  const now = new Date();
  if (coupon.isActive === false) {
    return { valid: false, message: 'This coupon is currently inactive.' };
  }
  if (coupon.startDate && new Date(coupon.startDate) > now) {
    return { valid: false, message: 'This coupon offer has not started yet.' };
  }
  if (coupon.endDate && new Date(coupon.endDate) < now) {
    return { valid: false, message: 'This coupon has expired.' };
  }
  if (coupon.usageLimit && (coupon.usedCount || 0) >= coupon.usageLimit) {
    return { valid: false, message: 'This coupon has reached its maximum usage limit.' };
  }
  if (coupon.firstOrderOnly && !isFirstOrder) {
    return { valid: false, message: 'This coupon is valid for 1st-time customers only.' };
  }
  const minPurchase = Number(coupon.minPurchaseAmount || 0);
  if (cartTotal < minPurchase) {
    return {
      valid: false,
      message: `Minimum order value of ₹${minPurchase} required to use this coupon.`
    };
  }
  const discountAmount = coupon.discountType === 'percentage'
    ? Math.round((cartTotal * Number(coupon.discount)) / 100)
    : Number(coupon.discount);

  return { valid: true, discountAmount, coupon };
};

// 1. Get all active & unexpired storefront coupons (for PDP, Dashboard, and Checkout)
export const getActiveCoupons = async (req, res) => {
  try {
    const now = new Date();
    if (isMongoConnected()) {
      const coupons = await Coupon.find({
        isActive: true,
        $or: [
          { startDate: { $lte: now } },
          { startDate: { $exists: false } },
          { startDate: null }
        ],
        endDate: { $gte: now }
      }).sort({ createdAt: -1 });

      if (coupons.length === 0) {
        const created = await Coupon.insertMany(getDefaultCouponsSeed().map(({ _id, ...rest }) => rest));
        return res.status(200).json({ success: true, coupons: created });
      }
      return res.status(200).json({ success: true, coupons });
    }

    const all = readLocalCoupons();
    const active = all.filter((c) => {
      if (c.isActive === false) return false;
      if (c.startDate && new Date(c.startDate) > now) return false;
      if (c.endDate && new Date(c.endDate) < now) return false;
      return true;
    });
    res.status(200).json({ success: true, coupons: active });
  } catch (error) {
    console.error('Error fetching active coupons:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// 2. Get all coupons for Admin Portal (includes expired/inactive)
export const getAllCouponsAdmin = async (req, res) => {
  try {
    if (isMongoConnected()) {
      const coupons = await Coupon.find().sort({ createdAt: -1 });
      return res.status(200).json({ success: true, coupons });
    }
    const coupons = readLocalCoupons();
    res.status(200).json({ success: true, coupons });
  } catch (error) {
    console.error('Error fetching admin coupons:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// 3. Create a new coupon (Admin)
export const createCoupon = async (req, res) => {
  try {
    const {
      code,
      badge,
      offerText,
      title,
      subtitle,
      discountType,
      discount,
      minPurchaseAmount,
      minOrder,
      firstOrderOnly,
      startDate,
      endDate,
      isActive,
      usageLimit
    } = req.body;

    if (!code || discount === undefined) {
      return res.status(400).json({ success: false, message: 'Code and discount are required.' });
    }

    const cleanCode = code.trim().toUpperCase();
    const resolvedEndDate = endDate ? new Date(endDate) : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const resolvedTitle = title || `Flat ₹${Number(discount)} OFF`;

    if (isMongoConnected()) {
      const existing = await Coupon.findOne({ code: cleanCode });
      if (existing) {
        return res.status(400).json({ success: false, message: `Coupon with code "${cleanCode}" already exists.` });
      }

      const coupon = new Coupon({
        code: cleanCode,
        badge: badge || 'SPECIAL',
        offerText: offerText || 'Offer 🎁',
        title: resolvedTitle,
        subtitle: subtitle || 'Limited Period Offer',
        discountType: discountType || 'fixed',
        discount: Number(discount),
        minPurchaseAmount: Number(minPurchaseAmount ?? minOrder ?? 0),
        firstOrderOnly: Boolean(firstOrderOnly),
        startDate: startDate ? new Date(startDate) : new Date(),
        endDate: resolvedEndDate,
        isActive: isActive !== false,
        usageLimit: Number(usageLimit || 1000)
      });

      await coupon.save();
      return res.status(201).json({ success: true, message: 'Coupon created successfully', coupon });
    }

    const coupons = readLocalCoupons();
    if (coupons.some(c => c.code === cleanCode)) {
      return res.status(400).json({ success: false, message: `Coupon with code "${cleanCode}" already exists.` });
    }

    const newCoupon = {
      _id: `cp_${Date.now()}`,
      code: cleanCode,
      badge: badge || 'SPECIAL',
      offerText: offerText || 'Offer 🎁',
      title: resolvedTitle,
      subtitle: subtitle || 'Limited Period Offer',
      discountType: discountType || 'fixed',
      discount: Number(discount),
      minPurchaseAmount: Number(minPurchaseAmount ?? minOrder ?? 0),
      firstOrderOnly: Boolean(firstOrderOnly),
      startDate: startDate ? new Date(startDate).toISOString() : new Date().toISOString(),
      endDate: resolvedEndDate.toISOString(),
      isActive: isActive !== false,
      usageLimit: Number(usageLimit || 1000),
      usedCount: 0,
      createdAt: new Date().toISOString()
    };

    coupons.unshift(newCoupon);
    dbStore.write('coupons', coupons);
    res.status(201).json({ success: true, message: 'Coupon created successfully', coupon: newCoupon });
  } catch (error) {
    console.error('Error creating coupon:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// 4. Update coupon (Admin)
export const updateCoupon = async (req, res) => {
  try {
    const { id } = req.params;
    const updateData = { ...req.body };
    if (updateData.code) {
      updateData.code = updateData.code.trim().toUpperCase();
    }

    if (isMongoConnected()) {
      if (updateData.startDate) updateData.startDate = new Date(updateData.startDate);
      if (updateData.endDate) updateData.endDate = new Date(updateData.endDate);

      const coupon = await Coupon.findByIdAndUpdate(id, updateData, { new: true, runValidators: true });
      if (!coupon) {
        return res.status(404).json({ success: false, message: 'Coupon not found.' });
      }
      return res.status(200).json({ success: true, message: 'Coupon updated successfully', coupon });
    }

    const coupons = readLocalCoupons();
    const idx = coupons.findIndex(c => String(c._id) === String(id));
    if (idx === -1) {
      return res.status(404).json({ success: false, message: 'Coupon not found.' });
    }

    coupons[idx] = { ...coupons[idx], ...updateData };
    dbStore.write('coupons', coupons);
    res.status(200).json({ success: true, message: 'Coupon updated successfully', coupon: coupons[idx] });
  } catch (error) {
    console.error('Error updating coupon:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// 5. Delete coupon (Admin)
export const deleteCoupon = async (req, res) => {
  try {
    const { id } = req.params;
    if (isMongoConnected()) {
      const coupon = await Coupon.findByIdAndDelete(id);
      if (!coupon) {
        return res.status(404).json({ success: false, message: 'Coupon not found.' });
      }
      return res.status(200).json({ success: true, message: 'Coupon deleted successfully' });
    }

    const coupons = readLocalCoupons();
    const filtered = coupons.filter(c => String(c._id) !== String(id));
    if (filtered.length === coupons.length) {
      return res.status(404).json({ success: false, message: 'Coupon not found.' });
    }
    dbStore.write('coupons', filtered);
    res.status(200).json({ success: true, message: 'Coupon deleted successfully' });
  } catch (error) {
    console.error('Error deleting coupon:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// 6. Validate & Claim Coupon in real-time (Storefront & Checkout)
export const validateCoupon = async (req, res) => {
  try {
    const { code, cartTotal = 0, customerEmail } = req.body;

    if (!code) {
      return res.status(400).json({ valid: false, message: 'Please enter a coupon code.' });
    }

    const cleanCode = code.trim().toUpperCase();

    if (isMongoConnected()) {
      const coupon = await Coupon.findOne({ code: cleanCode });
      if (!coupon) {
        return res.status(404).json({ valid: false, message: `Coupon "${cleanCode}" does not exist.` });
      }

      let isFirstOrder = true;
      if (customerEmail) {
        const pastOrders = await Order.countDocuments({
          $or: [
            { 'customer.email': customerEmail.toLowerCase().trim() },
            { userEmail: customerEmail.toLowerCase().trim() }
          ]
        });
        if (pastOrders > 0) isFirstOrder = false;
      }

      const result = coupon.isValid(Number(cartTotal), isFirstOrder);
      if (!result.valid) return res.status(400).json(result);

      return res.status(200).json({
        success: true,
        valid: true,
        message: `Coupon "${coupon.code}" claimed! Saved ₹${result.discountAmount}`,
        discountAmount: result.discountAmount,
        coupon: result.coupon
      });
    }

    const coupons = readLocalCoupons();
    const coupon = coupons.find(c => c.code === cleanCode);
    if (!coupon) {
      return res.status(404).json({ valid: false, message: `Coupon "${cleanCode}" does not exist.` });
    }

    let isFirstOrder = true;
    if (customerEmail) {
      const orders = dbStore.read('orders') || [];
      const emailLower = customerEmail.toLowerCase().trim();
      const hasOrders = orders.some(
        o => o.customer?.email?.toLowerCase().trim() === emailLower || o.userEmail?.toLowerCase().trim() === emailLower
      );
      if (hasOrders) isFirstOrder = false;
    }

    const result = validateLocalCoupon(coupon, Number(cartTotal), isFirstOrder);
    if (!result.valid) return res.status(400).json(result);

    res.status(200).json({
      success: true,
      valid: true,
      message: `Coupon "${coupon.code}" claimed! Saved ₹${result.discountAmount}`,
      discountAmount: result.discountAmount,
      coupon: result.coupon
    });
  } catch (error) {
    console.error('Error validating coupon:', error);
    res.status(500).json({ valid: false, message: error.message });
  }
};

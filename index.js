import express from "express";
import Stripe from "stripe";
import cors from "cors";
import { MongoClient, ObjectId } from "mongodb";
import "dotenv/config";

const app = express();
const port = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

// MongoDB connection
const client = new MongoClient(process.env.MONGODB_URI);

await client.connect();

console.log("You successfully connected to MongoDB!");

const database = client.db("gearloop");
const users = database.collection("user");
const equipments = database.collection("equipments");
const favorites = database.collection("favorites");
const bookings = database.collection("bookings");
const payments = database.collection("payments");

// Stripe
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

// Database indexes
await favorites.createIndex(
  { userId: 1, equipmentId: 1 },
  { unique: true }
);

await bookings.createIndex({
  userId: 1,
  createdAt: -1,
});

await bookings.createIndex({
  equipmentId: 1,
  startDate: 1,
  endDate: 1,
  status: 1,
});

// Verify requests coming from our Next.js server

const verifyInternalRequest = (req, res, next) => {
  const secret = req.headers["x-internal-secret"];

  if (
    !process.env.INTERNAL_API_SECRET ||
    secret !== process.env.INTERNAL_API_SECRET
  ) {
    return res.status(401).send({
      message: "Unauthorized request.",
    });
  }

  const userId = req.headers["x-user-id"];
  const userRole = req.headers["x-user-role"];

  if (!userId || !userRole) {
    return res.status(401).send({
      message: "User authentication required.",
    });
  }

  if (!["user", "owner", "admin"].includes(userRole)) {
    return res.status(403).send({
      message: "Invalid user role.",
    });
  }

  req.user = {
    id: userId,
    email: req.headers["x-user-email"] || "",
    name: req.headers["x-user-name"] || "",
    role: userRole,
  };

  next();
};

const verifyUser = (req, res, next) => {
  if (req.user.role !== "user") {
    return res.status(403).send({
      message: "Customer access only.",
    });
  }
  next();
};

const verifyOwner = (req, res, next) => {
  if (req.user.role !== "owner") {
    return res.status(403).send({
      message: "Owner access only.",
    });
  }
  next();
};

const verifyAdmin = (req, res, next) => {
  if (req.user.role !== "admin") {
    return res.status(403).send({
      message: "Admin access only.",
    });
  }
  next();
};


// Home
app.get("/", (req, res) => {
  res.send("Hello GEARLOOP!");
});

// Get all users
app.get("/users", verifyInternalRequest, verifyAdmin, async (req, res) => {
  try {
    const result = await users.find({}).toArray();
    res.send(result);
  } catch (error) {
    res.status(500).send({ message: "Failed to fetch users." });
  }
});

// Add new equipment

// Add new equipment (Owner only)
app.post("/equipments", verifyInternalRequest, verifyOwner, async (req, res) => {
  try {
    const equipment = {
      ...req.body,
      ownerId: req.user.id,
      ownerName: req.user.name,
      status: "pending",
      createdAt: new Date(),
    };

    const result = await equipments.insertOne(equipment);

    res.status(201).send({
      message: "Equipment submitted successfully. Waiting for admin approval.",
      insertedId: result.insertedId,
    });
  } catch (error) {
    console.error("Add equipment error:", error);

    res.status(500).send({
      message: "Failed to add equipment.",
    });
  }
});


// Get approved equipment with search, filters and sorting
app.get("/equipments", async (req, res) => {
  try {
    const {
      search,
      category,
      rentalType,
      minPrice,
      maxPrice,
      availability,
      sort,
    } = req.query;

    const query = {
      status: "approved",
    };

    // Search by name or location
    if (search) {
      query.$or = [
        { name: { $regex: search, $options: "i" } },
        { location: { $regex: search, $options: "i" } },
      ];
    }

    // Category filter
    if (category && category !== "All") {
      query.category = category;
    }

    // Rental type filter
    if (rentalType && rentalType !== "All") {
      query.rentalType = rentalType;
    }

    // Price filter
    if (minPrice || maxPrice) {
      query.rentalPrice = {};

      if (minPrice) {
        query.rentalPrice.$gte = Number(minPrice);
      }

      if (maxPrice) {
        query.rentalPrice.$lte = Number(maxPrice);
      }
    }

    // Availability filter
    if (availability === "available") {
      query.availableQuantity = { $gt: 0 };
    } else if (availability === "unavailable") {
      query.availableQuantity = { $lte: 0 };
    }

    // Sorting
    let sortOption = { createdAt: -1 };

    if (sort === "price-low") {
      sortOption = { rentalPrice: 1 };
    } else if (sort === "price-high") {
      sortOption = { rentalPrice: -1 };
    }

    const result = await equipments
      .find(query)
      .sort(sortOption)
      .limit(req.query.limit ? Number(req.query.limit) : 0)
      .toArray();

    res.send(result);
  } catch (error) {
    res.status(500).send({ message: "Failed to fetch equipment." });
  }
});

// Equipment details
app.get("/equipments/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).send({
        message: "Invalid equipment ID.",
      });
    }

    const equipment = await equipments.findOne({
      _id: new ObjectId(id),
      status: "approved",
    });

    if (!equipment) {
      return res.status(404).send({
        message: "Equipment not found.",
      });
    }

    res.send(equipment);
  } catch (error) {
    res.status(500).send({
      message: "Failed to fetch equipment.",
    });
  }
});

// ===============================
// FAVORITES ROUTES
// ===============================

// Add equipment to favorites
app.post("/favorites", verifyInternalRequest, verifyUser, async (req, res) => {
  try {
    const userId = req.user.id;
    const { equipmentId } = req.body;

    if (!equipmentId) {
      return res.status(400).send({
        message: "Equipment ID is required.",
      });
    }

    if (!ObjectId.isValid(equipmentId)) {
      return res.status(400).send({
        message: "Invalid equipment ID.",
      });
    }

    const equipment = await equipments.findOne({
      _id: new ObjectId(equipmentId),
      status: "approved",
    });

    if (!equipment) {
      return res.status(404).send({
        message: "Equipment not found.",
      });
    }

    const existingFavorite = await favorites.findOne({
      userId,
      equipmentId,
    });

    if (existingFavorite) {
      return res.status(409).send({
        message: "This equipment is already in your favorites.",
      });
    }

    const result = await favorites.insertOne({
      userId,
      equipmentId,
      createdAt: new Date(),
    });

    res.status(201).send({
      message: "Added to favorites successfully.",
      insertedId: result.insertedId,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).send({
        message: "This equipment is already in your favorites.",
      });
    }

    console.error("Add favorite error:", error);

    res.status(500).send({
      message: "Failed to add favorite.",
    });
  }
});

// Get favorite equipment
app.get("/favorites", verifyInternalRequest, verifyUser, async (req, res) => {
  try {
    const userId = req.user.id;

    const userFavorites = await favorites
      .find({ userId })
      .sort({ createdAt: -1 })
      .toArray();

    const equipmentIds = userFavorites.map(
      (item) => new ObjectId(item.equipmentId)
    );

    const favoriteEquipment = await equipments
      .find({
        _id: { $in: equipmentIds },
        status: "approved",
      })
      .toArray();

    const result = favoriteEquipment.map((equipment) => {
      const favorite = userFavorites.find(
        (item) => item.equipmentId === equipment._id.toString()
      );

      return {
        ...equipment,
        favoriteId: favorite?._id.toString(),
      };
    });

    res.send(result);
  } catch (error) {
    console.error("Fetch favorites error:", error);

    res.status(500).send({
      message: "Failed to fetch favorites.",
    });
  }
});

// Remove equipment from favorites
app.delete("/favorites/:id", verifyInternalRequest, verifyUser, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    if (!ObjectId.isValid(id)) {
      return res.status(400).send({
        message: "Invalid favorite ID.",
      });
    }

    const result = await favorites.deleteOne({
      _id: new ObjectId(id),
      userId,
    });

    if (result.deletedCount === 0) {
      return res.status(404).send({
        message: "Favorite not found.",
      });
    }

    res.send({
      message: "Removed from favorites successfully.",
    });
  } catch (error) {
    console.error("Remove favorite error:", error);

    res.status(500).send({
      message: "Failed to remove favorite.",
    });
  }
});


// ===============================
// BOOKING ROUTES
// ===============================

// Create a booking
app.post("/bookings", verifyInternalRequest, verifyUser, async (req, res) => {
  const mongoSession = client.startSession();
  let createdBooking = null;

  try {
    const {
      equipmentId,
      startDate,
      endDate,
      quantity,
      contactNumber,
      deliveryAddress,
      notes,
    } = req.body;

    if (
      !equipmentId ||
      !startDate ||
      !endDate ||
      !contactNumber?.trim() ||
      !deliveryAddress?.trim()
    ) {
      return res.status(400).send({
        message: "Please provide all required booking information.",
      });
    }

    if (!ObjectId.isValid(equipmentId)) {
      return res.status(400).send({
        message: "Invalid equipment ID.",
      });
    }

    const datePattern = /^\d{4}-\d{2}-\d{2}$/;

    if (!datePattern.test(startDate) || !datePattern.test(endDate)) {
      return res.status(400).send({
        message: "Invalid rental dates.",
      });
    }

    const start = new Date(`${startDate}T00:00:00.000Z`);
    const end = new Date(`${endDate}T00:00:00.000Z`);

    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime()) ||
      startDate !== start.toISOString().slice(0, 10) ||
      endDate !== end.toISOString().slice(0, 10) ||
      end < start
    ) {
      return res.status(400).send({
        message: "Please select valid rental dates.",
      });
    }

    const today = new Date().toISOString().slice(0, 10);

    if (startDate < today) {
      return res.status(400).send({
        message: "Start date cannot be in the past.",
      });
    }

    const requestedQuantity = Number(quantity);

    if (!Number.isInteger(requestedQuantity) || requestedQuantity < 1) {
      return res.status(400).send({
        message: "Please enter a valid quantity.",
      });
    }

    // Create the pending booking and check availability.
    await mongoSession.withTransaction(async () => {
      const equipment = await equipments.findOne(
        {
          _id: new ObjectId(equipmentId),
          status: "approved",
        },
        { session: mongoSession }
      );

      if (!equipment) {
        const error = new Error("Equipment not found.");
        error.statusCode = 404;
        throw error;
      }

      const availableQuantity = Number(equipment.availableQuantity);

      if (
        !Number.isInteger(availableQuantity) ||
        availableQuantity < 1
      ) {
        const error = new Error("This equipment is unavailable.");
        error.statusCode = 400;
        throw error;
      }

      if (requestedQuantity > availableQuantity) {
        const error = new Error(
          "Requested quantity is greater than the available quantity."
        );
        error.statusCode = 400;
        throw error;
      }

      // Prevent simultaneous transactions using the same availability.
      await equipments.updateOne(
        { _id: new ObjectId(equipmentId) },
        { $inc: { bookingVersion: 1 } },
        { session: mongoSession }
      );

      const overlappingBookings = await bookings
        .find(
          {
            equipmentId,
            status: { $in: ["pending", "confirmed"] },
            startDate: { $lte: endDate },
            endDate: { $gte: startDate },
          },
          { session: mongoSession }
        )
        .toArray();

      const alreadyBooked = overlappingBookings.reduce(
        (total, booking) => total + Number(booking.quantity || 0),
        0
      );

      const remainingQuantity = availableQuantity - alreadyBooked;

      if (requestedQuantity > remainingQuantity) {
        const error = new Error(
          `Only ${Math.max(0, remainingQuantity)} unit(s) are available for these dates.`
        );
        error.statusCode = 409;
        throw error;
      }

      // Calculate price on the server.
      const rentalDays =
        Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;

      const rentalType = String(
        equipment.rentalType || "day"
      ).toLowerCase();

      let rentalUnits = rentalDays;

      if (rentalType.includes("week")) {
        rentalUnits = Math.ceil(rentalDays / 7);
      } else if (rentalType.includes("month")) {
        rentalUnits = Math.ceil(rentalDays / 30);
      }

      const totalPrice =
        Number(equipment.rentalPrice) *
        rentalUnits *
        requestedQuantity;

      if (!Number.isFinite(totalPrice) || totalPrice <= 0) {
        const error = new Error("Invalid equipment rental price.");
        error.statusCode = 400;
        throw error;
      }

      const booking = {
        userId: req.user.id,
        userName: req.user.name,
        userEmail: req.user.email,

        equipmentId,
        equipmentName: equipment.name,
        equipmentImage: equipment.image || "",
        ownerId: equipment.ownerId,
        ownerName: equipment.ownerName,

        startDate,
        endDate,
        rentalDays,
        rentalUnits,
        rentalType,

        quantity: requestedQuantity,
        rentalPrice: Number(equipment.rentalPrice),
        totalPrice,

        contactNumber: contactNumber.trim(),
        deliveryAddress: deliveryAddress.trim(),
        notes: String(notes || "").trim(),

        status: "pending",
        paymentStatus: "pending",
        createdAt: new Date(),
      };

      const result = await bookings.insertOne(booking, {
        session: mongoSession,
      });

      createdBooking = {
        ...booking,
        _id: result.insertedId,
      };
    });

    // Create Stripe Checkout after the booking is saved.
    const checkoutSession = await stripe.checkout.sessions.create({
      mode: "payment",

      allowed_payment_method_types: ["card"],

      customer_email: req.user.email,

      line_items: [
        {
          price_data: {
            currency: "bdt",
            product_data: {
              name: createdBooking.equipmentName,
              description: `${createdBooking.rentalDays} rental day(s), ${createdBooking.quantity} unit(s)`,
            },
            // BDT is represented in paisa (100 paisa = 1 taka).
            unit_amount: Math.round(createdBooking.totalPrice * 100),
          },
          quantity: 1,
        },
      ],

      metadata: {
        bookingId: createdBooking._id.toString(),
        userId: req.user.id,
        equipmentId: equipmentId,
      },

      payment_intent_data: {
        metadata: {
          bookingId: createdBooking._id.toString(),
        },
      },

      success_url:
        `${process.env.CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,

      cancel_url:
        `${process.env.CLIENT_URL}/payment/cancel?bookingId=${createdBooking._id}`,
    });

    if (!checkoutSession.url) {
      throw new Error("Stripe did not return a checkout URL.");
    }

    // Save Stripe session ID in the booking.
    await bookings.updateOne(
      { _id: createdBooking._id },
      {
        $set: {
          stripeSessionId: checkoutSession.id,
        },
      }
    );

    return res.status(201).send({
      message: "Booking created. Please complete your payment.",
      booking: createdBooking,
      checkoutUrl: checkoutSession.url,
    });

  } catch (error) {
    console.error("Create booking error:", error);

    // If Checkout creation fails, don't leave a booking reserving stock.
    if (createdBooking?._id) {
      await bookings.updateOne(
        { _id: createdBooking._id },
        {
          $set: {
            status: "payment_failed",
            paymentStatus: "failed",
          },
        }
      ).catch((updateError) => {
        console.error("Booking cleanup error:", updateError);
      });
    }

    return res.status(error.statusCode || 500).send({
      message: error.message || "Failed to create booking.",
    });

  } finally {
    await mongoSession.endSession();
  }
});

// Verify payment directly with Stripe (no webhook required)
app.get("/bookings/verify-payment", verifyInternalRequest, verifyUser, async (req, res) => {
    try {
      const { session_id } = req.query;

      if (!session_id) {
        return res.status(400).send({
          message: "Payment session ID is required.",
        });
      }

      // Retrieve the Checkout Session directly from Stripe.
      const checkoutSession = await stripe.checkout.sessions.retrieve(
        String(session_id)
      );

      // Make sure the payment is complete and belongs to this user.
      if (
        checkoutSession.payment_status !== "paid" ||
        checkoutSession.metadata?.userId !== req.user.id
      ) {
        return res.status(400).send({
          message: "Payment is not successful.",
        });
      }

      const bookingId = checkoutSession.metadata?.bookingId;

      if (!bookingId || !ObjectId.isValid(bookingId)) {
        return res.status(400).send({
          message: "Invalid booking ID.",
        });
      }

      // Confirm this Checkout Session belongs to this booking.
      const booking = await bookings.findOne({
        _id: new ObjectId(bookingId),
        userId: req.user.id,
        stripeSessionId: checkoutSession.id,
      });

      if (!booking) {
        return res.status(404).send({
          message: "Booking not found.",
        });
      }

      // Update booking only after Stripe confirms payment.
      await bookings.updateOne(
        { _id: booking._id, userId: req.user.id },
        {
          $set: {
            paymentStatus: "paid",
            status: "confirmed",
            paidAt: new Date(),
          },
        }
      );

      // Save the payment record. Upsert avoids duplicate records.
      await payments.updateOne(
        { stripeSessionId: checkoutSession.id },
        {
          $set: {
            bookingId,
            userId: req.user.id,
            stripeSessionId: checkoutSession.id,
            paymentIntentId:
              typeof checkoutSession.payment_intent === "string"
                ? checkoutSession.payment_intent
                : checkoutSession.payment_intent?.id || null,
            amount: (checkoutSession.amount_total || 0) / 100,
            currency: checkoutSession.currency,
            paymentStatus: "paid",
            paidAt: new Date(),
          },
        },
        { upsert: true }
      );

      return res.send({
        message: "Payment verified successfully.",
        paymentStatus: "paid",
        bookingId,
      });
    } catch (error) {
      console.error("Payment verification error:", error);

      return res.status(500).send({
        message: "Failed to verify payment.",
      });
    }
  }
);

// Get the logged-in customer's bookings
app.get("/bookings/my-bookings", verifyInternalRequest, verifyUser, async (req, res) => {
  try {
    const result = await bookings
      .find({ userId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray();

    res.send(result);
  } catch (error) {
    console.error("Fetch bookings error:", error);

    res.status(500).send({
      message: "Failed to fetch bookings.",
    });
  }
});

// ===============================
// OWNER RENTAL ROUTES
// ===============================

// Get bookings for the logged-in equipment owner
app.get("/owner/rentals", verifyInternalRequest, verifyOwner, async (req, res) => {
  try {
    const result = await bookings
      .find({ ownerId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray();

    const rentals = result.map((booking) => ({
      ...booking,
      customer: {
        name: booking.userName || "Unknown customer",
        email: booking.userEmail || "",
      },
      equipment: {
        name: booking.equipmentName || "Equipment",
        image: booking.equipmentImage || "",
      },
      totalAmount: booking.totalPrice || 0,
      paymentStatus: booking.paymentStatus || "Unpaid",
      bookingStatus: booking.status || "pending",
    }));

    res.send({ rentals });
  } catch (error) {
    console.error("Fetch owner rentals error:", error);

    res.status(500).send({
      message: "Failed to fetch rental requests.",
    });
  }
});

// Owner confirms or rejects a booking
app.patch("/owner/rentals/:id", verifyInternalRequest, verifyOwner, async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!ObjectId.isValid(id)) {
      return res.status(400).send({
        message: "Invalid booking ID.",
      });
    }

    if (!["confirmed", "rejected"].includes(status)) {
      return res.status(400).send({
        message: "Status must be confirmed or rejected.",
      });
    }

    const result = await bookings.updateOne(
      {
        _id: new ObjectId(id),
        ownerId: req.user.id,
        status: "pending",
      },
      {
        $set: {
          status,
          updatedAt: new Date(),
        },
      }
    );

    if (result.matchedCount === 0) {
      return res.status(404).send({
        message: "Pending booking not found or you are not allowed to update it.",
      });
    }

    res.send({
      message: `Booking ${status} successfully.`,
    });
  } catch (error) {
    console.error("Update booking status error:", error);

    res.status(500).send({
      message: "Failed to update booking status.",
    });
  }
});

// Get owner's equipment
app.get("/owner/equipment", verifyInternalRequest, verifyOwner, async (req, res) => {
  try {
    const result = await equipments
      .find({ ownerId: req.user.id })
      .sort({ createdAt: -1 })
      .toArray();

    res.status(200).send({
      equipment: result,
    });
  } catch (error) {
    console.error("Fetch owner equipment error:", error);

    res.status(500).send({
      message: "Failed to fetch equipment.",
    });
  }
});


// Get one equipment item for the logged-in owner
app.get("/owner/equipment/:id", verifyInternalRequest, verifyOwner, async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).send({ message: "Invalid equipment ID." });
    }

    const equipment = await equipments.findOne({
      _id: new ObjectId(id),
      ownerId: req.user.id,
    });

    if (!equipment) {
      return res.status(404).send({
        message: "Equipment not found or you are not allowed to access it.",
      });
    }

    res.send({ equipment });
  } catch (error) {
    console.error("Get owner equipment error:", error);
    res.status(500).send({ message: "Failed to fetch equipment." });
  }
});


// Update equipment for the logged-in owner
app.patch("/owner/equipment/:id", verifyInternalRequest, verifyOwner, async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).send({ message: "Invalid equipment ID." });
    }

    const {
      name,
      description,
      category,
      location,
      rentalPrice,
      rentalType,
      availableQuantity,
      condition,
      brand,
      model,
      image,
      terms,
    } = req.body;

    const updates = {
      name,
      description,
      category,
      location,
      rentalPrice: Number(rentalPrice),
      rentalType,
      availableQuantity: Number(availableQuantity),
      condition,
      brand,
      model,
      image,
      terms,
      updatedAt: new Date(),
    };

    // Remove fields that were not provided
    Object.keys(updates).forEach((key) => {
      if (updates[key] === undefined) {
        delete updates[key];
      }
    });

    if (
      updates.rentalPrice !== undefined &&
      (!Number.isFinite(updates.rentalPrice) || updates.rentalPrice <= 0)
    ) {
      return res.status(400).send({ message: "Invalid rental price." });
    }

    if (
      updates.availableQuantity !== undefined &&
      (!Number.isInteger(updates.availableQuantity) ||
        updates.availableQuantity < 1)
    ) {
      return res.status(400).send({ message: "Invalid available quantity." });
    }

    const result = await equipments.updateOne(
      {
        _id: new ObjectId(id),
        ownerId: req.user.id,
      },
      { $set: updates }
    );

    if (result.matchedCount === 0) {
      return res.status(404).send({
        message: "Equipment not found or you are not allowed to update it.",
      });
    }

    res.send({ message: "Equipment updated successfully." });
  } catch (error) {
    console.error("Update owner equipment error:", error);
    res.status(500).send({ message: "Failed to update equipment." });
  }
});


// Delete equipment for the logged-in owner
app.delete("/owner/equipment/:id", verifyInternalRequest, verifyOwner, async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).send({ message: "Invalid equipment ID." });
    }

    const result = await equipments.deleteOne({
      _id: new ObjectId(id),
      ownerId: req.user.id,
    });

    if (result.deletedCount === 0) {
      return res.status(404).send({
        message: "Equipment not found or you are not allowed to delete it.",
      });
    }

    res.send({ message: "Equipment deleted successfully." });
  } catch (error) {
    console.error("Delete owner equipment error:", error);
    res.status(500).send({ message: "Failed to delete equipment." });
  }
});


// ===============================
// ADMIN EQUIPMENT ROUTES
// ===============================

// Get all equipment for admin
app.get("/admin/equipments", verifyInternalRequest, verifyAdmin, async (req, res) => {
  try {
    const result = await equipments
      .find({})
      .sort({ createdAt: -1 })
      .toArray();

    res.send(result);
  } catch (error) {
    res.status(500).send({ message: "Failed to fetch equipment." });
  }
});

// Update equipment or approve/reject it
app.patch("/admin/equipments/:id", verifyInternalRequest, verifyAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).send({ message: "Invalid equipment ID." });
    }

    const {
      name,
      category,
      rentalPrice,
      rentalType,
      availableQuantity,
      status,
    } = req.body;

    const updates = {};

    // Update equipment details
    if (name !== undefined) updates.name = name;
    if (category !== undefined) updates.category = category;
    if (rentalPrice !== undefined) {
      updates.rentalPrice = Number(rentalPrice);
    }
    if (rentalType !== undefined) updates.rentalType = rentalType;
    if (availableQuantity !== undefined) {
      updates.availableQuantity = Number(availableQuantity);
    }

    // Approve or reject equipment
    if (status !== undefined) {
      if (!["pending", "approved", "rejected"].includes(status)) {
        return res.status(400).send({
          message: "Invalid equipment status.",
        });
      }

      updates.status = status;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).send({
        message: "No changes provided.",
      });
    }

    const result = await equipments.updateOne(
      { _id: new ObjectId(id) },
      { $set: updates }
    );

    if (result.matchedCount === 0) {
      return res.status(404).send({
        message: "Equipment not found.",
      });
    }

    res.send({
      message: "Equipment updated successfully.",
    });
  } catch (error) {
    res.status(500).send({
      message: "Failed to update equipment.",
    });
  }
});

// Delete equipment
app.delete("/admin/equipments/:id", verifyInternalRequest, verifyAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).send({
        message: "Invalid equipment ID.",
      });
    }

    const result = await equipments.deleteOne({
      _id: new ObjectId(id),
    });

    if (result.deletedCount === 0) {
      return res.status(404).send({
        message: "Equipment not found.",
      });
    }

    res.send({
      message: "Equipment deleted successfully.",
    });
  } catch (error) {
    res.status(500).send({
      message: "Failed to delete equipment.",
    });
  }
});

// Start server
app.listen(port, () => {
  console.log(`GEARLOOP server listening on port ${port}`);
});
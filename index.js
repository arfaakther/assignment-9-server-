
import express from "express";
import cors from "cors";
import { MongoClient, ObjectId } from "mongodb";
import "dotenv/config";

const app = express();
const port = process.env.PORT || 5000;

// Middleware
app.use(express.json());
app.use(cors());

// MongoDB connection
const client = new MongoClient(process.env.MONGODB_URI);

await client.connect();

console.log("You successfully connected to MongoDB!");

const database = client.db("gearloop");
const users = database.collection("user");
const equipments = database.collection("equipments");

// Home
app.get("/", (req, res) => {
  res.send("Hello GEARLOOP!");
});

// Get all users
app.get("/users", async (req, res) => {
  try {
    const result = await users.find({}).toArray();
    res.send(result);
  } catch (error) {
    res.status(500).send({ message: "Failed to fetch users." });
  }
});

// Add new equipment
app.post("/equipments", async (req, res) => {
  try {
    const equipment = {
      ...req.body,
      status: "pending",
      createdAt: new Date(),
    };

    const result = await equipments.insertOne(equipment);

    res.send({
      message: "Equipment submitted successfully. Waiting for admin approval.",
      insertedId: result.insertedId,
    });
  } catch (error) {
    res.status(500).send({ message: "Failed to add equipment." });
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

// equipment details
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
// ADMIN EQUIPMENT ROUTES
// ===============================

// Get all equipment for admin
app.get("/admin/equipments", async (req, res) => {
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
app.patch("/admin/equipments/:id", async (req, res) => {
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
app.delete("/admin/equipments/:id", async (req, res) => {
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

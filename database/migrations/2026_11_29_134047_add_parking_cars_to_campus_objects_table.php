<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        Schema::table('campus_objects', function (Blueprint $table) {
            // Parking cars are kept with their lot so moving or resizing the lot
            // keeps its contents together and does not create another map resource.
            $table->json('parking_cars')->nullable()->after('seed');
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::table('campus_objects', function (Blueprint $table) {
            $table->dropColumn('parking_cars');
        });
    }
};

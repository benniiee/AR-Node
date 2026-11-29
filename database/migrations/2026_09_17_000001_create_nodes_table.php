<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('nodes', function (Blueprint $table) {
            $table->id();
            $table->string('name')->nullable();
            $table->string('type', 16)->default('route');
            $table->decimal('latitude', 10, 8);
            $table->decimal('longitude', 11, 8);
            $table->decimal('elevation', 5, 2)->default(0);
            $table->integer('floor_level')->default(0);
            $table->string('path_type', 16)->default('outside');
            $table->string('campus', 1)->default('A');
            $table->unsignedBigInteger('department_id')->nullable();
            $table->unsignedBigInteger('building_id')->nullable();
            $table->json('opening_hours')->nullable();
            $table->unsignedBigInteger('manager_id')->nullable();
            $table->unsignedBigInteger('created_by')->nullable();
            $table->boolean('is_public')->default(false);
            $table->foreign('manager_id')->references('id')->on('users')->nullOnDelete();
            $table->foreign('created_by')->references('id')->on('users')->nullOnDelete();
            $table->timestamps();
            $table->index('floor_level');
            $table->index('department_id');
            $table->index('building_id');
            $table->index('manager_id');
            $table->index('created_by');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('nodes');
    }
};
